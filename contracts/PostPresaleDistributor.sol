// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title PostPresaleDistributor
 * @notice Gestiona la distribución de tokens DWALL no vendidos tras la presale:
 *         - 20% del unsold: Reserva CEX (timelock 6 meses, retirable por owner)
 *         - 10% del unsold: Drip mensual a LiquidityManager (12 meses lineales)
 *
 *         El Presale envía el 30% del unsold a este contrato en stopPresale().
 *         El 70% restante va directo al LiquidityManager.
 */
contract PostPresaleDistributor is Ownable, ReentrancyGuard {
    IERC20 public immutable dwallToken;
    address public immutable liquidityManager;
    address public immutable presaleContract;

    // --- CEX Reserve (20% del unsold = 2/3 del balance inicial) ---
    uint256 public cexReserveTotal;
    uint256 public cexWithdrawn;
    uint256 public cexUnlockTime;
    uint256 public constant CEX_TIMELOCK = 180 days; // 6 meses

    // --- Drip Release (10% del unsold = 1/3 del balance inicial) ---
    uint256 public dripTotal;
    uint256 public dripReleased;
    uint256 public dripStartTime;
    uint256 public lastDripTime;
    uint256 public constant DRIP_INTERVAL = 30 days;
    uint256 public constant DRIP_INSTALLMENTS = 12;

    bool public initialized;

    event Initialized(uint256 totalAmount, uint256 cexReserve, uint256 dripAmount);
    event CEXWithdrawn(address indexed cexWallet, uint256 amount, uint256 timestamp);
    event DripReleased(uint256 installment, uint256 amount, uint256 timestamp);

    constructor(
        address _token,
        address _liquidityManager,
        address _presale
    ) Ownable(msg.sender) {
        require(_token != address(0) && _liquidityManager != address(0) && _presale != address(0), "Zero address");
        dwallToken = IERC20(_token);
        liquidityManager = _liquidityManager;
        presaleContract = _presale;
    }

    /**
     * @notice Inicializa la distribución. Llamado por el Presale tras transferir el 30% del unsold.
     */
    function initialize() external nonReentrant {
        require(!initialized, "Already initialized");
        require(msg.sender == presaleContract || msg.sender == owner(), "Unauthorized");

        uint256 balance = dwallToken.balanceOf(address(this));
        require(balance > 0, "No tokens received");

        // Del 30% recibido: 20/30 = 2/3 va a CEX, 10/30 = 1/3 va a drip
        cexReserveTotal = (balance * 2) / 3;
        dripTotal = balance - cexReserveTotal;

        cexUnlockTime = block.timestamp + CEX_TIMELOCK;
        dripStartTime = block.timestamp + DRIP_INTERVAL; // primera liberación a los 30 días
        lastDripTime = block.timestamp; // ancla del intervalo

        initialized = true;
        emit Initialized(balance, cexReserveTotal, dripTotal);
    }

    /**
     * @notice Owner retira tokens reservados para CEX tras el timelock.
     *         Permite múltiples retiradas a distintas wallets (varios listados).
     */
    function withdrawForCEX(address cexWallet, uint256 amount) external onlyOwner nonReentrant {
        require(initialized, "Not initialized");
        require(block.timestamp >= cexUnlockTime, "CEX timelock active");
        require(cexWallet != address(0), "Invalid wallet");
        require(amount > 0, "Zero amount");
        require(cexWithdrawn + amount <= cexReserveTotal, "Exceeds CEX reserve");

        cexWithdrawn += amount;
        require(dwallToken.transfer(cexWallet, amount), "Transfer failed");

        emit CEXWithdrawn(cexWallet, amount, block.timestamp);
    }

    /**
     * @notice Cualquiera puede ejecutar la liberación mensual. Envía al LiquidityManager.
     *         Reglas fijas, no depende de precio (anti-manipulación).
     */
    function releaseMonthlyDrip() external nonReentrant {
        require(initialized, "Not initialized");
        require(block.timestamp >= dripStartTime, "Drip not started");
        require(dripReleased < dripTotal, "Drip complete");
        require(block.timestamp >= lastDripTime + DRIP_INTERVAL, "Too early");

        uint256 installmentSize = dripTotal / DRIP_INSTALLMENTS;
        uint256 remaining = dripTotal - dripReleased;
        uint256 amount = remaining < installmentSize ? remaining : installmentSize;

        // Última cuota: enviar todo lo que queda (evita polvo por redondeo)
        if (dripReleased + installmentSize > dripTotal - installmentSize) {
            amount = remaining;
        }

        dripReleased += amount;
        lastDripTime = block.timestamp;

        require(dwallToken.transfer(liquidityManager, amount), "Transfer failed");

        uint256 installmentNumber = (dripReleased * DRIP_INSTALLMENTS + dripTotal - 1) / dripTotal;
        emit DripReleased(installmentNumber, amount, block.timestamp);
    }

    // ---------------- VIEW FUNCTIONS ----------------

    function getCEXReserveStatus() external view returns (
        uint256 total,
        uint256 withdrawn,
        uint256 available,
        uint256 unlockTime,
        bool isLocked
    ) {
        total = cexReserveTotal;
        withdrawn = cexWithdrawn;
        isLocked = block.timestamp < cexUnlockTime;
        available = isLocked ? 0 : (total - withdrawn);
        unlockTime = cexUnlockTime;
    }

    function getDripStatus() external view returns (
        uint256 total,
        uint256 released,
        uint256 remaining,
        uint256 nextReleaseTime,
        uint256 installmentSize,
        uint256 installmentsRemaining
    ) {
        total = dripTotal;
        released = dripReleased;
        remaining = total - released;
        nextReleaseTime = lastDripTime + DRIP_INTERVAL;
        installmentSize = dripTotal / DRIP_INSTALLMENTS;
        installmentsRemaining = remaining / installmentSize;
        if (installmentsRemaining * installmentSize < remaining) installmentsRemaining += 1;
    }
}
