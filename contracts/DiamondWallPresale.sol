// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "../../interfaces/IDiamondWallTreasury.sol";

/**
 * @title DiamondWallPresale V2
 * @notice Preventa de DWALL con entrega instantánea e integración Treasury V2
 */
contract DiamondWallPresale is Ownable, ReentrancyGuard, Pausable {

    IERC20 public immutable diamondCoin;
    IDiamondWallTreasury public treasury;
    address public liquidityManager;

    // Presale config
    uint256 public tokenPriceInBNB; // tokens por 1 BNB (620000 = 620k DWALL/BNB)
    uint256 public minPurchase;
    uint256 public maxPurchase;
    bool public presaleActive;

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
    event UnsoldTokensAutoTransferred(address indexed liquidityManager, uint256 amount);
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

    function stopPresale() external onlyOwner {
        if (!presaleActive) revert PresaleNotActive();
        presaleActive = false;
        emit PresaleStopped(block.timestamp);
        if (liquidityManager != address(0)) {
            uint256 remaining = diamondCoin.balanceOf(address(this));
            if (remaining > 0) {
                bool sent = diamondCoin.transfer(liquidityManager, remaining);
                if (!sent) revert TransferFailed();
                emit UnsoldTokensAutoTransferred(liquidityManager, remaining);
            }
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
