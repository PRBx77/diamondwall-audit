// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "../../interfaces/IDiamondWallTreasury.sol";
import "../../interfaces/IVenusBNB.sol";

/**
 * @title DiamondWallTreasuryV5
 * @notice Treasury con protecciones post-audit
 *
 * FIXES APLICADOS (AuditAid 2026-07-31):
 * - H-01: require(msg.value == _bnbAmount) para prevenir uso de BNB ocioso
 * - C-04: Settlar pending yields antes de aumentar depositedBNB
 * - H-02: Solo acreditar depositedBNB DENTRO del if de mint exitoso
 * - H-03: Verificar retorno de venus.mint() != 0
 * - C-03: Timelock 48h en emergencias (Timelock via Ownable2Step + delay explícito)
 * - Ownable2Step para prevenir pérdida accidental de ownership
 */
contract DiamondWallTreasuryV5 is IDiamondWallTreasury, Ownable2Step, ReentrancyGuard {

    address public crotalusToken;
    IVenusBNB public venus;

    uint256 public venusPercent;
    uint256 public poolsPercent;
    uint256 public adminPercent;
    address public adminWallet;

    struct UserYieldInfo {
        uint256 depositedBNB;
        uint256 lastClaimedRate;
        uint256 totalClaimed;
    }

    mapping(address => UserYieldInfo) public userYields;
    address[] public holders;
    mapping(address => bool) public isHolder;

    uint256 public totalBNBReceived;
    uint256 public totalBNBInVenus;
    uint256 public totalBNBPoolReserve;
    uint256 public totalBNBAdminFees;
    uint256 public totalYieldsClaimed;
    uint256 public initialExchangeRate;
    uint256 public poolReserveAvailable;

    mapping(address => bool) public authorizedSellers;
    address public liquidityManager;
    bool public depositsEnabled;

    // FIX C-03: Timelock para emergencias
    uint256 public constant EMERGENCY_DELAY = 48 hours;
    uint256 public emergencyWithdrawUnlockTime;
    uint256 public emergencyRedeemUnlockTime;

    event RevenueRecorded(uint256 amount, address indexed buyer, uint256 timestamp);
    event SplitExecuted(uint256 toVenus, uint256 toPools, uint256 toAdmin);
    event DepositedToVenus(uint256 bnbAmount);
    event YieldsClaimed(address indexed holder, uint256 amount);
    event PoolReserveForwarded(uint256 amount, address indexed lm);
    event PoolReserveWithdrawn(address indexed to, uint256 amount);
    event SellerAuthorized(address indexed seller, bool authorized);
    event LiquidityManagerUpdated(address indexed lm);
    event AdminWalletUpdated(address indexed wallet);
    event SplitUpdated(uint256 venus, uint256 pools, uint256 admin);
    event EmergencyWithdraw(address indexed to, uint256 amount);
    event EmergencyRedeemFromVenus(uint256 bnbRecovered);
    event EmergencyWithdrawScheduled(uint256 unlockTime);
    event EmergencyRedeemScheduled(uint256 unlockTime);

    error NotAuthorized();
    error InvalidAmount();
    error InvalidAddress();
    error InvalidSplit();
    error NoYieldsAvailable();
    error InsufficientPoolReserve();
    error TransferFailed();
    error VenusDepositFailed();
    error VenusRedeemFailed();
    error ValueMismatch();
    error EmergencyNotReady();
    error EmergencyNotScheduled();

    modifier onlyAuthorized() {
        if (!authorizedSellers[msg.sender] && msg.sender != owner()) revert NotAuthorized();
        _;
    }

    constructor(address _token, address _venus) Ownable(msg.sender) {
        crotalusToken = _token;
        venus = IVenusBNB(_venus);
        adminWallet = msg.sender;
        venusPercent = 50;
        poolsPercent = 45;
        adminPercent = 5;
        depositsEnabled = true;
        initialExchangeRate = venus.exchangeRateStored();
    }

    function recordSaleRevenue(uint256 bnbAmount) external override onlyAuthorized {
        if (bnbAmount == 0) revert InvalidAmount();
        totalBNBReceived += bnbAmount;
    }

    /**
     * @notice FIX H-01, C-04, H-02, H-03 aplicados
     */
    function recordSaleAndDeposit(address _buyer, uint256 _bnbAmount) external payable onlyAuthorized {
        if (_buyer == address(0)) revert InvalidAddress();
        if (_bnbAmount == 0) revert InvalidAmount();
        // FIX H-01: msg.value debe coincidir con _bnbAmount
        if (msg.value != _bnbAmount) revert ValueMismatch();

        totalBNBReceived += _bnbAmount;

        if (!isHolder[_buyer]) {
            isHolder[_buyer] = true;
            holders.push(_buyer);
        }

        uint256 toVenus = (_bnbAmount * venusPercent) / 100;
        uint256 toPools = (_bnbAmount * poolsPercent) / 100;
        uint256 toAdmin = _bnbAmount - toVenus - toPools;

        // FIX C-04: Settlar pending yields antes de aumentar depositedBNB
        if (userYields[_buyer].depositedBNB > 0 && userYields[_buyer].lastClaimedRate > 0) {
            uint256 pending = pendingYields(_buyer);
            if (pending > 0) {
                userYields[_buyer].totalClaimed += pending;
                totalYieldsClaimed += pending;
            }
            // Reset checkpoint al rate actual
            userYields[_buyer].lastClaimedRate = venus.exchangeRateStored();
        }

        // FIX H-02 + H-03: solo acreditar depositedBNB si mint tiene éxito
        if (depositsEnabled && address(this).balance >= toVenus && toVenus > 0) {
            uint256 mintResult = venus.mint{value: toVenus}();
            // FIX H-03: verificar retorno de mint
            if (mintResult != 0) revert VenusDepositFailed();
            totalBNBInVenus += toVenus;
            // FIX H-02: acreditar SOLO tras mint exitoso
            if (userYields[_buyer].lastClaimedRate == 0) {
                userYields[_buyer].lastClaimedRate = venus.exchangeRateStored();
            }
            userYields[_buyer].depositedBNB += toVenus;
        }

        // 45% → LiquidityManager
        if (liquidityManager != address(0) && toPools > 0) {
            (bool poolSuccess, ) = liquidityManager.call{value: toPools}("");
            if (poolSuccess) {
                emit PoolReserveForwarded(toPools, liquidityManager);
            } else {
                poolReserveAvailable += toPools;
            }
        } else {
            poolReserveAvailable += toPools;
        }
        totalBNBPoolReserve += toPools;

        // 5% → Admin
        if (toAdmin > 0 && adminWallet != address(0)) {
            totalBNBAdminFees += toAdmin;
            (bool success, ) = adminWallet.call{value: toAdmin}("");
            if (!success) revert TransferFailed();
        }

        emit RevenueRecorded(_bnbAmount, _buyer, block.timestamp);
        emit SplitExecuted(toVenus, toPools, toAdmin);
    }

    function claimYields() external nonReentrant {
        uint256 pending = pendingYields(msg.sender);
        if (pending == 0) revert NoYieldsAvailable();

        userYields[msg.sender].lastClaimedRate = venus.exchangeRateStored();
        userYields[msg.sender].totalClaimed += pending;
        totalYieldsClaimed += pending;

        uint256 result = venus.redeemUnderlying(pending);
        if (result != 0) revert VenusRedeemFailed();

        (bool success, ) = msg.sender.call{value: pending}("");
        if (!success) revert TransferFailed();

        emit YieldsClaimed(msg.sender, pending);
    }

    function pendingYields(address _holder) public view returns (uint256) {
        UserYieldInfo storage info = userYields[_holder];
        if (info.depositedBNB == 0 || info.lastClaimedRate == 0) return 0;
        uint256 currentRate = venus.exchangeRateStored();
        if (currentRate <= info.lastClaimedRate) return 0;
        uint256 rateGrowth = currentRate - info.lastClaimedRate;
        return (info.depositedBNB * rateGrowth) / info.lastClaimedRate;
    }

    function withdrawPoolReserve(uint256 _amount) external nonReentrant {
        if (msg.sender != liquidityManager && msg.sender != owner()) revert NotAuthorized();
        if (_amount == 0) revert InvalidAmount();
        if (_amount > poolReserveAvailable) revert InsufficientPoolReserve();
        poolReserveAvailable -= _amount;
        (bool success, ) = msg.sender.call{value: _amount}("");
        if (!success) revert TransferFailed();
        emit PoolReserveWithdrawn(msg.sender, _amount);
    }

    function authorizeSeller(address _seller, bool _authorized) external onlyOwner {
        authorizedSellers[_seller] = _authorized;
        emit SellerAuthorized(_seller, _authorized);
    }

    function setLiquidityManager(address _lm) external onlyOwner {
        if (_lm == address(0)) revert InvalidAddress();
        liquidityManager = _lm;
        emit LiquidityManagerUpdated(_lm);
    }

    function setAdminWallet(address _wallet) external onlyOwner {
        if (_wallet == address(0)) revert InvalidAddress();
        adminWallet = _wallet;
        emit AdminWalletUpdated(_wallet);
    }

    function setSplit(uint256 _venus, uint256 _pools, uint256 _admin) external onlyOwner {
        if (_venus + _pools + _admin != 100) revert InvalidSplit();
        venusPercent = _venus;
        poolsPercent = _pools;
        adminPercent = _admin;
        emit SplitUpdated(_venus, _pools, _admin);
    }

    function setVenus(address _venus) external onlyOwner {
        if (_venus == address(0)) revert InvalidAddress();
        venus = IVenusBNB(_venus);
    }

    function setDepositsEnabled(bool _enabled) external onlyOwner {
        depositsEnabled = _enabled;
    }

    function depositIdleBNBToVenus() external onlyOwner {
        uint256 idle = address(this).balance - poolReserveAvailable;
        if (idle == 0) revert InvalidAmount();
        uint256 result = venus.mint{value: idle}();
        if (result != 0) revert VenusDepositFailed();
        totalBNBInVenus += idle;
        emit DepositedToVenus(idle);
    }

    /**
     * @notice FIX C-03: Emergency con timelock de 48h
     * Paso 1: scheduleEmergencyRedeem() → 48h después → executeEmergencyRedeem()
     */
    function scheduleEmergencyRedeem() external onlyOwner {
        emergencyRedeemUnlockTime = block.timestamp + EMERGENCY_DELAY;
        emit EmergencyRedeemScheduled(emergencyRedeemUnlockTime);
    }

    function executeEmergencyRedeemFromVenus() external onlyOwner nonReentrant {
        if (emergencyRedeemUnlockTime == 0) revert EmergencyNotScheduled();
        if (block.timestamp < emergencyRedeemUnlockTime) revert EmergencyNotReady();
        emergencyRedeemUnlockTime = 0;

        uint256 vBalance = venus.balanceOf(address(this));
        if (vBalance == 0) revert InvalidAmount();
        uint256 balBefore = address(this).balance;
        uint256 result = venus.redeem(vBalance);
        if (result != 0) revert VenusRedeemFailed();
        emit EmergencyRedeemFromVenus(address(this).balance - balBefore);
    }

    function scheduleEmergencyWithdraw() external onlyOwner {
        emergencyWithdrawUnlockTime = block.timestamp + EMERGENCY_DELAY;
        emit EmergencyWithdrawScheduled(emergencyWithdrawUnlockTime);
    }

    function executeEmergencyWithdraw() external onlyOwner nonReentrant {
        if (emergencyWithdrawUnlockTime == 0) revert EmergencyNotScheduled();
        if (block.timestamp < emergencyWithdrawUnlockTime) revert EmergencyNotReady();
        emergencyWithdrawUnlockTime = 0;

        uint256 balance = address(this).balance;
        if (balance == 0) revert InvalidAmount();
        (bool success, ) = owner().call{value: balance}("");
        if (!success) revert TransferFailed();
        emit EmergencyWithdraw(owner(), balance);
    }

    function cancelEmergencyWithdraw() external onlyOwner {
        emergencyWithdrawUnlockTime = 0;
    }

    function cancelEmergencyRedeem() external onlyOwner {
        emergencyRedeemUnlockTime = 0;
    }

    function calculateTotalYields() public view override returns (uint256) {
        uint256 total = 0;
        for (uint256 i = 0; i < holders.length; i++) {
            total += pendingYields(holders[i]);
        }
        return total + totalYieldsClaimed;
    }

    function getTreasuryStats() external view override returns (
        uint256, uint256, uint256, uint256
    ) {
        return (totalBNBReceived, totalBNBInVenus, calculateTotalYields(), address(this).balance);
    }

    function getFullStats() external view returns (
        uint256 received_,
        uint256 inVenus_,
        uint256 totalYields_,
        uint256 claimed_,
        uint256 balance_,
        uint256 holdersCount_,
        uint256 poolReserve_,
        uint256 adminFees_
    ) {
        return (
            totalBNBReceived, totalBNBInVenus, calculateTotalYields(),
            totalYieldsClaimed, address(this).balance, holders.length,
            poolReserveAvailable, totalBNBAdminFees
        );
    }

    function getSplitConfig() external view returns (
        uint256 venus_, uint256 pools_, uint256 admin_, address adminWallet_
    ) {
        return (venusPercent, poolsPercent, adminPercent, adminWallet);
    }

    function getUserYieldInfo(address _user) external view returns (
        uint256 depositedBNB_,
        uint256 pendingYields_,
        uint256 totalClaimed_,
        uint256 lastClaimedRate_
    ) {
        return (
            userYields[_user].depositedBNB,
            pendingYields(_user),
            userYields[_user].totalClaimed,
            userYields[_user].lastClaimedRate
        );
    }

    function getHoldersCount() external view returns (uint256) {
        return holders.length;
    }

    function getPoolStats(uint256) external view returns (
        string memory, uint256, uint256, uint256, uint256, bool
    ) {
        return ("Venus BSC", 100, 0, totalBNBInVenus, totalYieldsClaimed, depositsEnabled);
    }

    function getAllPoolsStats() external view returns (
        uint256[] memory chainIds, uint256[] memory allocations,
        uint256[] memory apys, uint256[] memory investedAmounts, uint256[] memory yields
    ) {
        chainIds = new uint256[](1);
        allocations = new uint256[](1);
        apys = new uint256[](1);
        investedAmounts = new uint256[](1);
        yields = new uint256[](1);
        chainIds[0] = 56;
        allocations[0] = 100;
        investedAmounts[0] = totalBNBInVenus;
        yields[0] = totalYieldsClaimed;
    }

    receive() external payable {}
}
