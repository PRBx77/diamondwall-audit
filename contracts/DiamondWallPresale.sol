// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "../../interfaces/IDiamondWallTreasury.sol";

interface IPostPresaleDistributor {
    function initialize() external;
}

/**
 * @title DiamondWallPresale V2 (Updated)
 * @notice Preventa de DWALL con entrega instantánea, integración Treasury V2
 *         y distribución 70/30 al cerrar la presale:
 *           - 70% del unsold → LiquidityManager (pools DEX)
 *           - 30% del unsold → PostPresaleDistributor (20% CEX + 10% drip)
 *         Si el distributor no está configurado, el comportamiento original se mantiene
 *         (100% al LiquidityManager) para retrocompatibilidad.
 */
contract DiamondWallPresale is Ownable, ReentrancyGuard, Pausable {

    IERC20 public immutable diamondCoin;
    IDiamondWallTreasury public treasury;
    address public liquidityManager;
    address public postPresaleDistributor;

    // Presale config
    uint256 public tokenPriceInBNB; // tokens por 1 BNB (620000 = 620k DWALL/BNB)
    uint256 public minPurchase;
    uint256 public maxPurchase;
    bool public presaleActive;

    // Distribución al cerrar presale (en porcentajes, base 100)
    uint256 public constant LIQUIDITY_SHARE = 70;
    uint256 public constant DISTRIBUTOR_SHARE = 30;

    // Stats
    uint256 public totalBNBRaised;
    uint256 public totalTokensSold;
    uint256 public totalParticipants;

    // User tracking
    mapping(address => uint256) public userContributions;
    mapping(address => uint256) public userTokens;
    mapping(address => bool) public hasParticipated;

    // Whitelist
    bool public whitelistEnabled;
    mapping(address => bool) public isWhitelisted;

    // Events
    event TokensPurchased(address indexed buyer, uint256 bnbAmount, uint256 tokenAmount);
    event PresaleStarted(uint256 timestamp);
    event PresaleStopped(uint256 timestamp);
    event PriceUpdated(uint256 oldPrice, uint256 newPrice);
    event LimitsUpdated(uint256 minPurchase, uint256 maxPurchase);
    event TreasuryUpdated(address indexed treasury);
    event LiquidityManagerUpdated(address indexed liquidityManager);
    event PostPresaleDistributorUpdated(address indexed distributor);
    event UnsoldTokensAutoTransferred(address indexed liquidityManager, uint256 amount);
    event UnsoldTokensDistributed(uint256 toLiquidity, uint256 toDistributor);
    event WhitelistUpdated(address indexed account, bool status);
    event WhitelistToggled(bool enabled);
    event TokensWithdrawn(address indexed to, uint256 amount);
    event BNBWithdrawn(address indexed to, uint256 amount);

    // Errors
    error PresaleNotActive();
    error PresaleAlreadyActive();
    error BelowMinPurchase();
    error AboveMaxPurchase();
    error InsufficientTokens();
    error InvalidAddress();
    error InvalidAmount();
    error NotWhitelisted();
    error TransferFailed();
    error TreasuryNotSet();
    error DistributorInitFailed();

    constructor(
        address _token,
        address _treasury,
        uint256 _pricePerBNB
    ) Ownable(msg.sender) {
        diamondCoin = IERC20(_token);
        treasury = IDiamondWallTreasury(_treasury);
        tokenPriceInBNB = _pricePerBNB;

        minPurchase = 0.01 ether;
        maxPurchase = 10 ether;
        presaleActive = false;
        whitelistEnabled = false;
    }

    // ============ Buy Tokens ============

    function buyTokens() external payable nonReentrant whenNotPaused {
        if (!presaleActive) revert PresaleNotActive();
        if (msg.value < minPurchase) revert BelowMinPurchase();
        if (userContributions[msg.sender] + msg.value > maxPurchase) revert AboveMaxPurchase();
        if (whitelistEnabled && !isWhitelisted[msg.sender]) revert NotWhitelisted();

        uint256 tokenAmount = (msg.value * tokenPriceInBNB * 10**18) / 1 ether;

        if (diamondCoin.balanceOf(address(this)) < tokenAmount) revert InsufficientTokens();

        // Actualizar stats
        if (!hasParticipated[msg.sender]) {
            hasParticipated[msg.sender] = true;
            totalParticipants++;
        }
        userContributions[msg.sender] += msg.value;
        userTokens[msg.sender] += tokenAmount;
        totalBNBRaised += msg.value;
        totalTokensSold += tokenAmount;

        // Enviar tokens al comprador
        bool tokenSent = diamondCoin.transfer(msg.sender, tokenAmount);
        if (!tokenSent) revert TransferFailed();

        // Registrar venta en Treasury y enviar BNB
        if (address(treasury) != address(0)) {
            treasury.recordSaleAndDeposit{value: msg.value}(msg.sender, msg.value);
        }

        emit TokensPurchased(msg.sender, msg.value, tokenAmount);
    }

    // ============ Admin Functions ============

    function startPresale() external onlyOwner {
        if (presaleActive) revert PresaleAlreadyActive();
        presaleActive = true;
        emit PresaleStarted(block.timestamp);
    }

    /**
     * @notice Cierra la presale y distribuye los tokens no vendidos.
     *         - Si hay distributor configurado: 70% a LM + 30% a distributor.
     *         - Si no hay distributor: 100% al LM (comportamiento legacy).
     *         - Si no hay LM: no transfiere (igual que antes).
     */
    function stopPresale() external onlyOwner {
        if (!presaleActive) revert PresaleNotActive();
        presaleActive = false;
        emit PresaleStopped(block.timestamp);

        if (liquidityManager == address(0)) return;

        uint256 remaining = diamondCoin.balanceOf(address(this));
        if (remaining == 0) return;

        if (postPresaleDistributor == address(0)) {
            // Legacy: todo al LM
            bool sent = diamondCoin.transfer(liquidityManager, remaining);
            if (!sent) revert TransferFailed();
            emit UnsoldTokensAutoTransferred(liquidityManager, remaining);
        } else {
            // Nuevo: split 70/30
            uint256 toLiquidity = (remaining * LIQUIDITY_SHARE) / 100;
            uint256 toDistributor = remaining - toLiquidity;

            bool sentLM = diamondCoin.transfer(liquidityManager, toLiquidity);
            if (!sentLM) revert TransferFailed();

            bool sentDist = diamondCoin.transfer(postPresaleDistributor, toDistributor);
            if (!sentDist) revert TransferFailed();

            // Inicializar el distributor
            try IPostPresaleDistributor(postPresaleDistributor).initialize() {
                // ok
            } catch {
                revert DistributorInitFailed();
            }

            emit UnsoldTokensAutoTransferred(liquidityManager, toLiquidity);
            emit UnsoldTokensDistributed(toLiquidity, toDistributor);
        }
    }

    function updatePrice(uint256 _newPriceInBNB) external onlyOwner {
        if (_newPriceInBNB == 0) revert InvalidAmount();
        uint256 oldPrice = tokenPriceInBNB;
        tokenPriceInBNB = _newPriceInBNB;
        emit PriceUpdated(oldPrice, _newPriceInBNB);
    }

    function updateLimits(uint256 _minPurchase, uint256 _maxPurchase) external onlyOwner {
        if (_minPurchase == 0 || _maxPurchase == 0) revert InvalidAmount();
        if (_minPurchase > _maxPurchase) revert InvalidAmount();
        minPurchase = _minPurchase;
        maxPurchase = _maxPurchase;
        emit LimitsUpdated(_minPurchase, _maxPurchase);
    }

    function setTreasury(address _treasury) external onlyOwner {
        if (_treasury == address(0)) revert InvalidAddress();
        treasury = IDiamondWallTreasury(_treasury);
        emit TreasuryUpdated(_treasury);
    }

    function setLiquidityManager(address _lm) external onlyOwner {
        if (_lm == address(0)) revert InvalidAddress();
        liquidityManager = _lm;
        emit LiquidityManagerUpdated(_lm);
    }

    function setPostPresaleDistributor(address _distributor) external onlyOwner {
        if (_distributor == address(0)) revert InvalidAddress();
        postPresaleDistributor = _distributor;
        emit PostPresaleDistributorUpdated(_distributor);
    }

    // Whitelist
    function setWhitelistEnabled(bool _enabled) external onlyOwner {
        whitelistEnabled = _enabled;
        emit WhitelistToggled(_enabled);
    }

    function addToWhitelist(address[] calldata _addresses) external onlyOwner {
        for (uint256 i = 0; i < _addresses.length; i++) {
            isWhitelisted[_addresses[i]] = true;
            emit WhitelistUpdated(_addresses[i], true);
        }
    }

    function removeFromWhitelist(address[] calldata _addresses) external onlyOwner {
        for (uint256 i = 0; i < _addresses.length; i++) {
            isWhitelisted[_addresses[i]] = false;
            emit WhitelistUpdated(_addresses[i], false);
        }
    }

    // Withdraw
    function withdrawUnsoldTokens(uint256 amount) external onlyOwner {
        if (presaleActive) revert PresaleAlreadyActive();
        if (amount == 0) revert InvalidAmount();
        uint256 bal = diamondCoin.balanceOf(address(this));
        if (bal < amount) revert InsufficientTokens();
        bool sent = diamondCoin.transfer(owner(), amount);
        if (!sent) revert TransferFailed();
        emit TokensWithdrawn(owner(), amount);
    }

    function withdrawBNB() external onlyOwner nonReentrant {
        uint256 balance = address(this).balance;
        if (balance == 0) revert InvalidAmount();
        (bool success, ) = owner().call{value: balance}("");
        if (!success) revert TransferFailed();
        emit BNBWithdrawn(owner(), balance);
    }

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    // ============ View Functions ============

    function getUserInfo(address _user) external view returns (
        uint256 contribution,
        uint256 tokens,
        bool participated
    ) {
        return (userContributions[_user], userTokens[_user], hasParticipated[_user]);
    }

    function getPresaleInfo() external view returns (
        uint256 price,
        uint256 minBuy,
        uint256 maxBuy,
        uint256 raised,
        uint256 sold,
        uint256 participants,
        uint256 remaining,
        bool active
    ) {
        return (
            tokenPriceInBNB,
            minPurchase,
            maxPurchase,
            totalBNBRaised,
            totalTokensSold,
            totalParticipants,
            diamondCoin.balanceOf(address(this)),
            presaleActive
        );
    }

    receive() external payable {
        revert("Use buyTokens()");
    }
}
