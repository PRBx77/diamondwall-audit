// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title MarketingTreasury
 * @notice Contrato público y transparente para gestionar el presupuesto de marketing
 *         de DiamondWall. Cada pago queda registrado on-chain con razón obligatoria
 *         y categoría, accesible públicamente para auditoría comunitaria.
 *
 *         Categorías soportadas:
 *           - INFLUENCER : Pagos a creadores de contenido / promotores
 *           - LISTING    : Costes de listado en CEX, CMC, CoinGecko, etc.
 *           - AUDIT      : Auditorías de seguridad
 *           - BOUNTY     : Recompensas a la comunidad / bug bounty
 *           - OPERATIONS : Costes operativos del proyecto
 *           - OTHER      : Otros gastos justificados
 */
contract MarketingTreasury is Ownable, ReentrancyGuard {
    IERC20 public immutable dwallToken;

    struct Payment {
        address recipient;
        uint256 amount;
        string reason;
        bytes32 category;
        uint256 timestamp;
    }

    Payment[] public payments;

    // Trackers públicos
    uint256 public totalSpent;
    mapping(address => uint256) public totalReceivedBy;
    mapping(bytes32 => uint256) public totalSpentByCategory;

    // Categorías válidas (constantes públicas para verificación)
    bytes32 public constant CAT_INFLUENCER = keccak256("INFLUENCER");
    bytes32 public constant CAT_LISTING    = keccak256("LISTING");
    bytes32 public constant CAT_AUDIT      = keccak256("AUDIT");
    bytes32 public constant CAT_BOUNTY     = keccak256("BOUNTY");
    bytes32 public constant CAT_OPERATIONS = keccak256("OPERATIONS");
    bytes32 public constant CAT_OTHER      = keccak256("OTHER");

    event PaymentExecuted(
        uint256 indexed paymentId,
        address indexed recipient,
        uint256 amount,
        bytes32 indexed category,
        string reason,
        uint256 timestamp
    );

    constructor(address _token) Ownable(msg.sender) {
        require(_token != address(0), "Zero token address");
        dwallToken = IERC20(_token);
    }

    /**
     * @notice Ejecuta un pago de marketing. Requiere razón descriptiva y categoría válida.
     */
    function makePayment(
        address recipient,
        uint256 amount,
        string calldata reason,
        bytes32 category
    ) external onlyOwner nonReentrant {
        require(recipient != address(0), "Invalid recipient");
        require(amount > 0, "Zero amount");
        require(bytes(reason).length >= 10, "Reason must be >= 10 chars");
        require(_isValidCategory(category), "Invalid category");
        require(dwallToken.balanceOf(address(this)) >= amount, "Insufficient balance");

        uint256 paymentId = payments.length;
        payments.push(Payment({
            recipient: recipient,
            amount: amount,
            reason: reason,
            category: category,
            timestamp: block.timestamp
        }));

        totalSpent += amount;
        totalReceivedBy[recipient] += amount;
        totalSpentByCategory[category] += amount;

        require(dwallToken.transfer(recipient, amount), "Transfer failed");

        emit PaymentExecuted(paymentId, recipient, amount, category, reason, block.timestamp);
    }

    /**
     * @notice Pago en lote (ej: campaña con varios influencers).
     */
    function makeBatchPayments(
        address[] calldata recipients,
        uint256[] calldata amounts,
        string[] calldata reasons,
        bytes32 category
    ) external onlyOwner nonReentrant {
        require(recipients.length == amounts.length && amounts.length == reasons.length, "Length mismatch");
        require(recipients.length > 0 && recipients.length <= 50, "Invalid batch size");
        require(_isValidCategory(category), "Invalid category");

        for (uint256 i = 0; i < recipients.length; i++) {
            require(recipients[i] != address(0), "Invalid recipient");
            require(amounts[i] > 0, "Zero amount");
            require(bytes(reasons[i]).length >= 10, "Reason must be >= 10 chars");
            require(dwallToken.balanceOf(address(this)) >= amounts[i], "Insufficient balance");

            uint256 paymentId = payments.length;
            payments.push(Payment({
                recipient: recipients[i],
                amount: amounts[i],
                reason: reasons[i],
                category: category,
                timestamp: block.timestamp
            }));

            totalSpent += amounts[i];
            totalReceivedBy[recipients[i]] += amounts[i];
            totalSpentByCategory[category] += amounts[i];

            require(dwallToken.transfer(recipients[i], amounts[i]), "Transfer failed");

            emit PaymentExecuted(paymentId, recipients[i], amounts[i], category, reasons[i], block.timestamp);
        }
    }

    // ---------------- VIEW FUNCTIONS ----------------

    function getPaymentCount() external view returns (uint256) {
        return payments.length;
    }

    function getPayment(uint256 paymentId) external view returns (
        address recipient,
        uint256 amount,
        string memory reason,
        bytes32 category,
        uint256 timestamp
    ) {
        require(paymentId < payments.length, "Invalid id");
        Payment memory p = payments[paymentId];
        return (p.recipient, p.amount, p.reason, p.category, p.timestamp);
    }

    /**
     * @notice Devuelve los últimos N pagos (paginación inversa).
     */
    function getRecentPayments(uint256 limit) external view returns (Payment[] memory) {
        uint256 total = payments.length;
        if (limit > total) limit = total;
        Payment[] memory result = new Payment[](limit);
        for (uint256 i = 0; i < limit; i++) {
            result[i] = payments[total - 1 - i];
        }
        return result;
    }

    function getBalance() external view returns (uint256) {
        return dwallToken.balanceOf(address(this));
    }

    function getTreasuryStats() external view returns (
        uint256 currentBalance,
        uint256 totalSpentSoFar,
        uint256 totalPaymentsCount
    ) {
        currentBalance = dwallToken.balanceOf(address(this));
        totalSpentSoFar = totalSpent;
        totalPaymentsCount = payments.length;
    }

    // ---------------- INTERNAL ----------------

    function _isValidCategory(bytes32 category) internal pure returns (bool) {
        return category == CAT_INFLUENCER
            || category == CAT_LISTING
            || category == CAT_AUDIT
            || category == CAT_BOUNTY
            || category == CAT_OPERATIONS
            || category == CAT_OTHER;
    }
}
