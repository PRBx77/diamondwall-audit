// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/**
 * @title DiamondWallStakingV2
 * @notice Sistema de staking con protecciones post-audit
 *
 * FIXES APLICADOS (AuditAid 2026-07-31):
 * - C-01: emergencyWithdrawAll SOLO puede sacar el excedente (nunca principal)
 * - C-02: claimRewards revierte si no hay pool de rewards suficiente
 * - Ownable2Step para prevenir pérdida accidental de ownership
 */
contract DiamondWallStakingV2 is Ownable2Step, ReentrancyGuard, Pausable {

    IERC20 public immutable diamondToken;

    uint256 public minStakeAmount;
    uint256 public rewardRate;
    uint256 public lastUpdateTime;
    uint256 public rewardPerTokenStored;

    uint256 private _totalStaked;

    struct UserStake {
        uint256 amount;
        uint256 rewardPerTokenPaid;
        uint256 rewards;
        uint256 stakeTimestamp;
    }

    mapping(address => UserStake) public userStakes;
    uint256 public totalStakers;

    event Staked(address indexed user, uint256 amount);
    event Unstaked(address indexed user, uint256 amount);
    event RewardsClaimed(address indexed user, uint256 amount);
    event RewardRateUpdated(uint256 newRate);
    event MinStakeUpdated(uint256 newMin);
    event RewardsDeposited(uint256 amount);
    event EmergencyWithdraw(address indexed user, uint256 amount);

    error BelowMinStake();
    error InsufficientStake();
    error NoRewards();
    error InvalidAmount();
    error TransferFailed();
    error InsufficientRewardPool();

    constructor(address _token) Ownable(msg.sender) {
        diamondToken = IERC20(_token);
        minStakeAmount = 100 * 10**18;
        rewardRate = 0;
        lastUpdateTime = block.timestamp;
    }

    modifier updateReward(address _account) {
        rewardPerTokenStored = rewardPerToken();
        lastUpdateTime = block.timestamp;
        if (_account != address(0)) {
            userStakes[_account].rewards = earned(_account);
            userStakes[_account].rewardPerTokenPaid = rewardPerTokenStored;
        }
        _;
    }

    function stake(uint256 _amount) external nonReentrant whenNotPaused updateReward(msg.sender) {
        if (_amount < minStakeAmount) revert BelowMinStake();
        if (userStakes[msg.sender].amount == 0) {
            totalStakers++;
            userStakes[msg.sender].stakeTimestamp = block.timestamp;
        }
        userStakes[msg.sender].amount += _amount;
        _totalStaked += _amount;
        bool success = diamondToken.transferFrom(msg.sender, address(this), _amount);
        if (!success) revert TransferFailed();
        emit Staked(msg.sender, _amount);
    }

    function unstake(uint256 _amount) external nonReentrant updateReward(msg.sender) {
        if (_amount == 0) revert InvalidAmount();
        if (userStakes[msg.sender].amount < _amount) revert InsufficientStake();
        userStakes[msg.sender].amount -= _amount;
        _totalStaked -= _amount;
        if (userStakes[msg.sender].amount == 0) {
            totalStakers--;
        }
        bool success = diamondToken.transfer(msg.sender, _amount);
        if (!success) revert TransferFailed();
        emit Unstaked(msg.sender, _amount);
    }

    /**
     * @notice FIX C-02: Solo paga rewards del excedente sobre principal
     */
    function claimRewards() external nonReentrant updateReward(msg.sender) {
        uint256 reward = userStakes[msg.sender].rewards;
        if (reward == 0) revert NoRewards();

        // FIX C-02: verificar que hay pool de rewards suficiente (excedente sobre principal)
        uint256 balance = diamondToken.balanceOf(address(this));
        uint256 rewardPool = balance > _totalStaked ? balance - _totalStaked : 0;
        if (reward > rewardPool) revert InsufficientRewardPool();

        userStakes[msg.sender].rewards = 0;
        bool success = diamondToken.transfer(msg.sender, reward);
        if (!success) revert TransferFailed();
        emit RewardsClaimed(msg.sender, reward);
    }

    function rewardPerToken() public view returns (uint256) {
        if (_totalStaked == 0) {
            return rewardPerTokenStored;
        }
        return rewardPerTokenStored + (
            (block.timestamp - lastUpdateTime) * rewardRate * 1e18 / _totalStaked
        );
    }

    function earned(address _account) public view returns (uint256) {
        return (
            userStakes[_account].amount *
            (rewardPerToken() - userStakes[_account].rewardPerTokenPaid) / 1e18
        ) + userStakes[_account].rewards;
    }

    function totalStaked() external view returns (uint256) {
        return _totalStaked;
    }

    function getUserStakeInfo(address _user) external view returns (
        uint256 staked_,
        uint256 pendingRewards,
        uint256 stakedSince
    ) {
        return (userStakes[_user].amount, earned(_user), userStakes[_user].stakeTimestamp);
    }

    function getStakingInfo() external view returns (
        uint256 totalStaked_,
        uint256 totalStakers_,
        uint256 rewardRate_,
        uint256 minStake_,
        uint256 rewardPool_
    ) {
        uint256 balance = diamondToken.balanceOf(address(this));
        return (
            _totalStaked,
            totalStakers,
            rewardRate,
            minStakeAmount,
            balance > _totalStaked ? balance - _totalStaked : 0
        );
    }

    function setRewardRate(uint256 _rate) external onlyOwner updateReward(address(0)) {
        rewardRate = _rate;
        emit RewardRateUpdated(_rate);
    }

    function setMinStakeAmount(uint256 _min) external onlyOwner {
        if (_min == 0) revert InvalidAmount();
        minStakeAmount = _min;
        emit MinStakeUpdated(_min);
    }

    function depositRewards(uint256 _amount) external onlyOwner {
        if (_amount == 0) revert InvalidAmount();
        bool success = diamondToken.transferFrom(msg.sender, address(this), _amount);
        if (!success) revert TransferFailed();
        emit RewardsDeposited(_amount);
    }

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    /**
     * @notice FIX C-01: SOLO puede retirar el excedente (nunca principal de stakers)
     */
    function emergencyWithdrawAll() external onlyOwner {
        uint256 balance = diamondToken.balanceOf(address(this));
        // FIX C-01: solo excedente sobre principal
        uint256 withdrawable = balance > _totalStaked ? balance - _totalStaked : 0;
        if (withdrawable == 0) revert InvalidAmount();
        bool success = diamondToken.transfer(owner(), withdrawable);
        if (!success) revert TransferFailed();
        emit EmergencyWithdraw(owner(), withdrawable);
    }
}
