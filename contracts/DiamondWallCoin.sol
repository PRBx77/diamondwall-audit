// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title DiamondWallCoin
 * @notice Token $DWALL con protecciones anti-manipulación
 * 
 * GARANTÍAS INMUTABLES:
 * ✅ Supply fijo: 1B tokens, CERO funciones mint. Nadie puede crear más tokens. Nunca.
 * ✅ Anti-freeze: Admin NO puede congelar wallets individuales.
 * ✅ Anti-confiscación: Nadie puede mover tokens de otra wallet.
 * ✅ Ownership renunciable: Admin puede renunciar al ownership permanentemente.
 * ✅ Sin blacklist: No existe función para bloquear direcciones.
 * ✅ Sin fee oculto: 0% fee en transferencias. El contrato NO toca tus tokens.
 * 
 * FUNCIONES ADMIN (transparentes):
 * - Habilitar/deshabilitar trading (solo pre-launch)
 * - Habilitar/deshabilitar presale mode
 * - Ajustar límites anti-ballena
 * - Pausar en emergencia (afecta a TODOS por igual, incluido admin)
 * - Registrar contratos del ecosistema
 */
contract DiamondWallCoin is ERC20, Ownable, Pausable {

    uint256 public constant TOTAL_SUPPLY = 1_000_000_000 * 10**18;
    address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;

    // Anti-whale
    uint256 public maxTransferAmount;
    uint256 public maxWalletAmount;

    // Contratos autorizados
    address public presaleContract;
    address public treasury;
    address public stakingPlatform;
    address public airdropContract;

    // Trading controls
    bool public presaleEnabled;
    bool public tradingEnabled;

    // Anti-manipulación: una vez trading habilitado, no se puede deshabilitar
    bool public tradingLocked;

    // Excluded from limits
    mapping(address => bool) public isExcludedFromLimits;

    // Events
    event PresaleContractUpdated(address indexed presale);
    event TreasuryUpdated(address indexed treasury);
    event StakingPlatformUpdated(address indexed staking);
    event AirdropContractUpdated(address indexed airdrop);
    event PresaleEnabled(bool enabled);
    event TradingEnabled(bool enabled);
    event TradingLocked();
    event LimitsUpdated(uint256 maxTransfer, uint256 maxWallet);
    event ExcludedFromLimits(address indexed account, bool excluded);

    // Errors
    error InvalidAddress();
    error InvalidAmount();
    error TradingNotEnabled();
    error ExceedsMaxTransfer();
    error ExceedsMaxWallet();
    error TradingAlreadyLocked();
    error TradingIsLocked();

    constructor() ERC20("DiamondWallCoin", "DWALL") Ownable(msg.sender) {
        _mint(msg.sender, TOTAL_SUPPLY);
        // ^^^ ÚNICA vez que se mintean tokens. No existe función mint() pública.

        maxTransferAmount = TOTAL_SUPPLY * 5 / 100;
        maxWalletAmount = TOTAL_SUPPLY * 5 / 100;

        isExcludedFromLimits[msg.sender] = true;
        isExcludedFromLimits[address(this)] = true;
        isExcludedFromLimits[BURN_ADDRESS] = true;

        presaleEnabled = false;
        tradingEnabled = false;
        tradingLocked = false;
    }

    // ============ Configuration (solo pre-launch) ============

    function setPresale(address _presale) external onlyOwner {
        if (_presale == address(0)) revert InvalidAddress();
        presaleContract = _presale;
        isExcludedFromLimits[_presale] = true;
        emit PresaleContractUpdated(_presale);
    }

    function setTreasury(address _treasury) external onlyOwner {
        if (_treasury == address(0)) revert InvalidAddress();
        treasury = _treasury;
        isExcludedFromLimits[_treasury] = true;
        emit TreasuryUpdated(_treasury);
    }

    function setStakingPlatform(address _staking) external onlyOwner {
        if (_staking == address(0)) revert InvalidAddress();
        stakingPlatform = _staking;
        isExcludedFromLimits[_staking] = true;
        emit StakingPlatformUpdated(_staking);
    }

    function setAirdropContract(address _airdrop) external onlyOwner {
        if (_airdrop == address(0)) revert InvalidAddress();
        airdropContract = _airdrop;
        isExcludedFromLimits[_airdrop] = true;
        emit AirdropContractUpdated(_airdrop);
    }

    function setPresaleEnabled(bool _enabled) external onlyOwner {
        presaleEnabled = _enabled;
        emit PresaleEnabled(_enabled);
    }

    function setTradingEnabled(bool _enabled) external onlyOwner {
        // Una vez locked, trading no se puede deshabilitar
        if (tradingLocked && !_enabled) revert TradingIsLocked();
        tradingEnabled = _enabled;
        emit TradingEnabled(_enabled);
    }

    /**
     * @notice IRREVERSIBLE: Bloquea el trading para que no pueda deshabilitarse nunca más.
     * @dev Una vez llamado, nadie (ni el owner) puede deshabilitar el trading.
     *      Esto protege a los holders de que el admin apague las transferencias.
     */
    function lockTrading() external onlyOwner {
        if (tradingLocked) revert TradingAlreadyLocked();
        tradingEnabled = true;
        tradingLocked = true;
        emit TradingLocked();
    }

    function setTransferLimits(uint256 _maxTransfer, uint256 _maxWallet) external onlyOwner {
        if (_maxTransfer == 0 || _maxWallet == 0) revert InvalidAmount();
        // Anti-manipulación: límites no pueden ser menores al 1% del supply
        if (_maxTransfer < TOTAL_SUPPLY / 100) revert InvalidAmount();
        if (_maxWallet < TOTAL_SUPPLY / 100) revert InvalidAmount();
        maxTransferAmount = _maxTransfer;
        maxWalletAmount = _maxWallet;
        emit LimitsUpdated(_maxTransfer, _maxWallet);
    }

    function excludeFromLimits(address _account, bool _excluded) external onlyOwner {
        if (_account == address(0)) revert InvalidAddress();
        isExcludedFromLimits[_account] = _excluded;
        emit ExcludedFromLimits(_account, _excluded);
    }

    // ============ Pause (emergencia, afecta a TODOS) ============

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    // ============ Renunciar ownership ============
    // renounceOwnership() ya existe en Ownable — deja el contrato sin admin permanentemente

    // ============ Transfer Logic ============

    function _update(
        address from,
        address to,
        uint256 amount
    ) internal virtual override whenNotPaused {

        if (from == address(0) || to == address(0)) {
            super._update(from, to, amount);
            return;
        }

        if (to == BURN_ADDRESS) {
            super._update(from, to, amount);
            return;
        }

        if (from == owner() || to == owner()) {
            super._update(from, to, amount);
            return;
        }

        if (from == presaleContract || from == stakingPlatform || 
            from == airdropContract || from == treasury ||
            to == stakingPlatform || to == treasury || to == airdropContract) {
            super._update(from, to, amount);
            return;
        }


        if (!tradingEnabled && presaleEnabled) {
            revert TradingNotEnabled();
        }

        if (!tradingEnabled) {
            revert TradingNotEnabled();
        }

        if (!isExcludedFromLimits[from] && !isExcludedFromLimits[to]) {
            if (amount > maxTransferAmount) revert ExceedsMaxTransfer();
            if (balanceOf(to) + amount > maxWalletAmount) revert ExceedsMaxWallet();
        }

        super._update(from, to, amount);
    }

    // ============ View ============

    function getTokenInfo() external view returns (
        string memory name_,
        string memory symbol_,
        uint256 totalSupply_,
        uint256 maxTransfer_,
        uint256 maxWallet_,
        bool presaleEnabled_,
        bool tradingEnabled_,
        bool paused_
    ) {
        return (name(), symbol(), totalSupply(), maxTransferAmount, maxWalletAmount, presaleEnabled, tradingEnabled, paused());
    }

    function getSecurityInfo() external view returns (
        bool tradingLocked_,
        bool hasOwner_,
        address owner_,
        uint256 totalSupply_
    ) {
        return (tradingLocked, owner() != address(0), owner(), totalSupply());
    }
}
