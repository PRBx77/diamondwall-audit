// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/**
 * @title DiamondWallAirdrop
 * @notice Airdrop con claim público + campañas admin
 * @dev Cualquier wallet puede reclamar 100 DWALL una sola vez.
 *      Admin puede ejecutar campañas por lotes.
 */
contract DiamondWallAirdrop is Ownable, ReentrancyGuard, Pausable {

    IERC20 public immutable diamondToken;

    // Airdrop público config
    uint256 public claimAmount;       // 100 DWALL por claim
    uint256 public maxTotalClaims;    // 250 wallets máximo
    uint256 public totalPublicClaims; // Claims realizados

    // Campaign tracking
    struct AirdropCampaign {
        string name;
        uint256 totalAmount;
        uint256 recipientCount;
        uint256 timestamp;
        bool executed;
    }

    uint256 public totalAirdrops;
    uint256 public totalTokensDistributed;
    uint256 public totalRecipients;

    mapping(uint256 => AirdropCampaign) public campaigns;
    mapping(address => uint256) public userTotalReceived;
    mapping(address => bool) public hasReceivedAirdrop;
    mapping(address => bool) public hasClaimedPublic; // Para claim público

    // Events
    event AirdropClaimed(address indexed claimer, uint256 amount);
    event AirdropExecuted(uint256 indexed campaignId, string name, uint256 totalAmount, uint256 recipients);
    event SingleAirdrop(address indexed recipient, uint256 amount, uint256 campaignId);
    event TokensWithdrawn(address indexed to, uint256 amount);
    event TokensBurned(uint256 amount);
    event ClaimConfigUpdated(uint256 claimAmount, uint256 maxClaims);

    // Errors
    error InvalidAddress();
    error InvalidAmount();
    error InsufficientBalance();
    error ArrayLengthMismatch();
    error EmptyArray();
    error TransferFailed();
    error AlreadyClaimed();
    error AirdropSoldOut();

    constructor(address _token) Ownable(msg.sender) {
        diamondToken = IERC20(_token);
        claimAmount = 100 * 10**18;    // 100 DWALL
        maxTotalClaims = 250;           // 250 wallets
    }

    // ============ Claim Público (cualquiera) ============

    /**
     * @notice Cualquier wallet puede reclamar tokens gratis
     * @dev Sin onlyOwner — 100% público y autónomo
     */
    function claimAirdrop() external nonReentrant whenNotPaused {
        if (hasClaimedPublic[msg.sender]) revert AlreadyClaimed();
        if (totalPublicClaims >= maxTotalClaims) revert AirdropSoldOut();
        if (diamondToken.balanceOf(address(this)) < claimAmount) revert InsufficientBalance();

        hasClaimedPublic[msg.sender] = true;
        totalPublicClaims++;

        userTotalReceived[msg.sender] += claimAmount;
        if (!hasReceivedAirdrop[msg.sender]) {
            hasReceivedAirdrop[msg.sender] = true;
            totalRecipients++;
        }
        totalTokensDistributed += claimAmount;

        bool success = diamondToken.transfer(msg.sender, claimAmount);
        if (!success) revert TransferFailed();

        emit AirdropClaimed(msg.sender, claimAmount);
    }

    // ============ Campañas Admin (lotes) ============

    function executeAirdrop(
        string calldata _name,
        address[] calldata _recipients,
        uint256[] calldata _amounts
    ) external onlyOwner nonReentrant whenNotPaused {
        if (_recipients.length == 0) revert EmptyArray();
        if (_recipients.length != _amounts.length) revert ArrayLengthMismatch();

        uint256 campaignId = totalAirdrops;
        uint256 totalAmount = 0;

        for (uint256 i = 0; i < _recipients.length; i++) {
            if (_recipients[i] == address(0)) revert InvalidAddress();
            if (_amounts[i] == 0) revert InvalidAmount();
            totalAmount += _amounts[i];
        }

        if (diamondToken.balanceOf(address(this)) < totalAmount) revert InsufficientBalance();

        for (uint256 i = 0; i < _recipients.length; i++) {
            bool success = diamondToken.transfer(_recipients[i], _amounts[i]);
            if (!success) revert TransferFailed();

            userTotalReceived[_recipients[i]] += _amounts[i];
            if (!hasReceivedAirdrop[_recipients[i]]) {
                hasReceivedAirdrop[_recipients[i]] = true;
                totalRecipients++;
            }
            emit SingleAirdrop(_recipients[i], _amounts[i], campaignId);
        }

        campaigns[campaignId] = AirdropCampaign({
            name: _name,
            totalAmount: totalAmount,
            recipientCount: _recipients.length,
            timestamp: block.timestamp,
            executed: true
        });

        totalAirdrops++;
        totalTokensDistributed += totalAmount;
        emit AirdropExecuted(campaignId, _name, totalAmount, _recipients.length);
    }

    function singleAirdrop(address _recipient, uint256 _amount) external onlyOwner nonReentrant whenNotPaused {
        if (_recipient == address(0)) revert InvalidAddress();
        if (_amount == 0) revert InvalidAmount();
        if (diamondToken.balanceOf(address(this)) < _amount) revert InsufficientBalance();

        bool success = diamondToken.transfer(_recipient, _amount);
        if (!success) revert TransferFailed();

        userTotalReceived[_recipient] += _amount;
        if (!hasReceivedAirdrop[_recipient]) {
            hasReceivedAirdrop[_recipient] = true;
            totalRecipients++;
        }
        totalTokensDistributed += _amount;
        emit SingleAirdrop(_recipient, _amount, totalAirdrops);
    }

    // ============ Admin ============

    function setClaimConfig(uint256 _claimAmount, uint256 _maxClaims) external onlyOwner {
        if (_claimAmount == 0 || _maxClaims == 0) revert InvalidAmount();
        claimAmount = _claimAmount;
        maxTotalClaims = _maxClaims;
        emit ClaimConfigUpdated(_claimAmount, _maxClaims);
    }

    function withdrawTokens(uint256 _amount) external onlyOwner {
        if (_amount == 0) revert InvalidAmount();
        if (diamondToken.balanceOf(address(this)) < _amount) revert InsufficientBalance();
        bool success = diamondToken.transfer(owner(), _amount);
        if (!success) revert TransferFailed();
        emit TokensWithdrawn(owner(), _amount);
    }

    function burnTokens(uint256 _amount) external onlyOwner {
        if (_amount == 0) revert InvalidAmount();
        if (diamondToken.balanceOf(address(this)) < _amount) revert InsufficientBalance();
        address burnAddr = 0x000000000000000000000000000000000000dEaD;
        bool success = diamondToken.transfer(burnAddr, _amount);
        if (!success) revert TransferFailed();
        emit TokensBurned(_amount);
    }

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    // ============ View ============

    function getAirdropStats() external view returns (
        uint256 campaigns_,
        uint256 distributed_,
        uint256 recipients_,
        uint256 remaining_
    ) {
        return (totalAirdrops, totalTokensDistributed, totalRecipients, diamondToken.balanceOf(address(this)));
    }

    function getPublicClaimStats() external view returns (
        uint256 claimAmount_,
        uint256 maxClaims_,
        uint256 totalClaimed_,
        uint256 remaining_
    ) {
        return (claimAmount, maxTotalClaims, totalPublicClaims, maxTotalClaims - totalPublicClaims);
    }

    function getCampaignInfo(uint256 _id) external view returns (
        string memory name, uint256 totalAmount, uint256 recipientCount, uint256 timestamp, bool executed
    ) {
        AirdropCampaign storage c = campaigns[_id];
        return (c.name, c.totalAmount, c.recipientCount, c.timestamp, c.executed);
    }

    function getUserAirdropInfo(address _user) external view returns (
        uint256 totalReceived, bool hasReceived, bool hasClaimedFree
    ) {
        return (userTotalReceived[_user], hasReceivedAirdrop[_user], hasClaimedPublic[_user]);
    }
}
