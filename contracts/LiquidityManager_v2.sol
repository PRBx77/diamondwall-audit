// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "../../interfaces/IPancakeRouter.sol";

/**
 * @title LiquidityManagerV2
 * @notice Gestión automática de pools con protecciones post-audit
 *
 * FIXES APLICADOS (AuditAid 2026-07-31):
 * - H-04: Usar amountETH real retornado (no poolBNB enviado) para tracking
 * - H-04: createPool solo devuelve msg.value no usado en ESA llamada
 * - H-05: 5% slippage protection en _autoDistribute (igual que createPool manual)
 * - M-05: updateDEXRouter ELIMINADO (routers son inmutables tras constructor)
 * - receive() revierte si sender no es treasury
 * - Ownable2Step para prevenir pérdida accidental de ownership
 */
contract LiquidityManagerV2 is Ownable2Step, ReentrancyGuard {

    IERC20 public immutable token;

    struct DEXConfig {
        string name;
        address router;
        bool enabled;
        uint256 weight;
    }

    DEXConfig[4] public dexes;

    struct LiquidityPool {
        uint256 dexId;
        address pairAddress;
        uint256 tokenAmount;
        uint256 ethAmount;
        uint256 lpTokens;
        uint256 createdAt;
        uint256 lastUpdated;
        bool active;
    }

    LiquidityPool[] public pools;
    mapping(uint256 => uint256) public dexToPoolId;
    mapping(uint256 => bool) public dexHasPool;

    uint256 public totalTokensInPools;
    uint256 public totalETHInPools;
    uint256 public activePools;
    uint256 public pendingBNB;

    address public treasury;
    bool public autoDistributeEnabled;
    uint256 public minAutoDistribute;

    // FIX H-05: slippage configurable (por defecto 5%)
    uint256 public slippageBps = 500; // 500 = 5%
    uint256 public constant BPS_BASE = 10000;
    uint256 public constant MAX_SLIPPAGE_BPS = 2000; // Max 20%

    event PoolCreated(uint256 indexed poolId, uint256 indexed dexId, string dexName, uint256 tokenAmount, uint256 ethAmount);
    event LiquidityAdded(uint256 indexed poolId, uint256 tokenAmount, uint256 ethAmount);
    event LiquidityAutoDistributed(uint256 totalBNB, uint256 poolsCount);
    event BNBReceived(address indexed from, uint256 amount);
    event DEXWeightUpdated(uint256 indexed dexId, uint256 newWeight);
    event SlippageUpdated(uint256 newBps);

    error InvalidAmount();
    error InvalidAddress();
    error InvalidDEXId();
    error DEXNotEnabled();
    error PoolNotActive();
    error PoolAlreadyExists();
    error NoPoolForDEX();
    error InsufficientBalance();
    error TransferFailed();
    error NotTreasury();
    error InvalidWeights();
    error NoPendingBNB();
    error NoActivePools();
    error WithdrawNotAllowed();
    error SlippageTooHigh();

    constructor(
        address _token,
        address _pancakeRouter,
        address _biswapRouter,
        address _apeswapRouter,
        address _babyswapRouter
    ) Ownable(msg.sender) {
        token = IERC20(_token);
        // FIX M-05: Routers INMUTABLES tras constructor (no updateDEXRouter)
        dexes[0] = DEXConfig("PancakeSwap", _pancakeRouter, true, 40);
        dexes[1] = DEXConfig("BiSwap", _biswapRouter, true, 30);
        dexes[2] = DEXConfig("ApeSwap", _apeswapRouter, true, 20);
        dexes[3] = DEXConfig("BabySwap", _babyswapRouter, true, 10);
        autoDistributeEnabled = true;
        minAutoDistribute = 0.1 ether;
    }

    function receiveBNBFromTreasury() external payable {
        if (msg.sender != treasury && msg.sender != owner()) revert NotTreasury();
        if (msg.value == 0) revert InvalidAmount();

        pendingBNB += msg.value;
        emit BNBReceived(msg.sender, msg.value);

        if (autoDistributeEnabled && pendingBNB >= minAutoDistribute && activePools > 0) {
            _autoDistribute();
        }
    }

    /**
     * @notice FIX H-04 + H-05: tracking correcto de amountETH real + slippage
     */
    function _autoDistribute() internal {
        if (pendingBNB == 0) return;
        if (activePools == 0) return;

        uint256 tokenBalance = token.balanceOf(address(this));
        if (tokenBalance == 0) return;

        uint256 totalUsed = 0;
        uint256 bnbToDistribute = pendingBNB;

        uint256 totalWeight = 0;
        for (uint256 i = 0; i < 4; i++) {
            if (dexHasPool[i] && pools[dexToPoolId[i]].active && dexes[i].enabled) {
                totalWeight += dexes[i].weight;
            }
        }
        if (totalWeight == 0) return;

        for (uint256 i = 0; i < 4; i++) {
            if (!dexHasPool[i] || !pools[dexToPoolId[i]].active || !dexes[i].enabled) continue;

            uint256 poolBNB = (bnbToDistribute * dexes[i].weight) / totalWeight;
            if (poolBNB == 0) continue;

            uint256 poolTokens = (tokenBalance * dexes[i].weight) / totalWeight;
            if (poolTokens == 0) continue;

            uint256 poolId = dexToPoolId[i];
            IPancakeRouter router = IPancakeRouter(dexes[i].router);
            token.approve(address(router), poolTokens);

            // FIX H-05: aplicar slippage protection
            uint256 minToken = (poolTokens * (BPS_BASE - slippageBps)) / BPS_BASE;
            uint256 minETH = (poolBNB * (BPS_BASE - slippageBps)) / BPS_BASE;

            try router.addLiquidityETH{value: poolBNB}(
                address(token),
                poolTokens,
                minToken,  // FIX H-05
                minETH,    // FIX H-05
                address(this),
                block.timestamp + 300
            ) returns (uint256 amountToken, uint256 amountETH, uint256 liquidity) {
                pools[poolId].tokenAmount += amountToken;
                pools[poolId].ethAmount += amountETH;
                pools[poolId].lpTokens += liquidity;
                pools[poolId].lastUpdated = block.timestamp;
                totalTokensInPools += amountToken;
                totalETHInPools += amountETH;
                // FIX H-04: contar amountETH REAL usado, no poolBNB enviado
                totalUsed += amountETH;

                emit LiquidityAdded(poolId, amountToken, amountETH);
            } catch {
                // Reset approval en caso de fallo
                token.approve(address(router), 0);
                continue;
            }
            // Reset approval tras uso
            token.approve(address(router), 0);
        }

        // FIX H-04: reducir pendingBNB por lo REALMENTE usado
        pendingBNB -= totalUsed;
        if (totalUsed > 0) {
            emit LiquidityAutoDistributed(totalUsed, activePools);
        }
    }

    function forceDistribute() external onlyOwner {
        if (pendingBNB == 0) revert NoPendingBNB();
        if (activePools == 0) revert NoActivePools();
        _autoDistribute();
    }

    /**
     * @notice FIX H-04: solo devuelve el msg.value NO USADO en esta llamada
     */
    function createPool(
        uint256 _dexId,
        uint256 _tokenAmount
    ) external payable onlyOwner nonReentrant {
        if (_dexId > 3) revert InvalidDEXId();
        if (!dexes[_dexId].enabled) revert DEXNotEnabled();
        if (dexHasPool[_dexId]) revert PoolAlreadyExists();
        if (_tokenAmount == 0 || msg.value == 0) revert InvalidAmount();
        if (token.balanceOf(address(this)) < _tokenAmount) revert InsufficientBalance();

        IPancakeRouter router = IPancakeRouter(dexes[_dexId].router);
        token.approve(address(router), _tokenAmount);

        (uint256 amountToken, uint256 amountETH, uint256 liquidity) = router.addLiquidityETH{value: msg.value}(
            address(token), _tokenAmount,
            (_tokenAmount * 95) / 100, (msg.value * 95) / 100,
            address(this), block.timestamp + 300
        );

        address factory = router.factory();
        address pair = IPancakeFactory(factory).getPair(address(token), router.WETH());

        uint256 poolId = pools.length;
        pools.push(LiquidityPool({
            dexId: _dexId, pairAddress: pair,
            tokenAmount: amountToken, ethAmount: amountETH,
            lpTokens: liquidity, createdAt: block.timestamp,
            lastUpdated: block.timestamp, active: true
        }));

        dexToPoolId[_dexId] = poolId;
        dexHasPool[_dexId] = true;
        totalTokensInPools += amountToken;
        totalETHInPools += amountETH;
        activePools++;

        // Reset approval
        token.approve(address(router), 0);

        // FIX H-04: devolver SOLO el msg.value no usado en esta llamada
        uint256 unusedETH = msg.value - amountETH;
        if (unusedETH > 0) {
            (bool success, ) = owner().call{value: unusedETH}("");
            if (!success) revert TransferFailed();
        }

        emit PoolCreated(poolId, _dexId, dexes[_dexId].name, amountToken, amountETH);
    }

    // ============ Admin Config ============

    function setTreasury(address _treasury) external onlyOwner {
        if (_treasury == address(0)) revert InvalidAddress();
        treasury = _treasury;
    }

    function setDEXWeight(uint256 _dexId, uint256 _weight) external onlyOwner {
        if (_dexId > 3) revert InvalidDEXId();
        dexes[_dexId].weight = _weight;
        emit DEXWeightUpdated(_dexId, _weight);
    }

    function toggleDEX(uint256 _dexId, bool _enabled) external onlyOwner {
        if (_dexId > 3) revert InvalidDEXId();
        dexes[_dexId].enabled = _enabled;
    }

    // FIX M-05: updateDEXRouter ELIMINADO — routers son inmutables

    function setAutoDistribute(bool _enabled, uint256 _minAmount) external onlyOwner {
        autoDistributeEnabled = _enabled;
        minAutoDistribute = _minAmount;
    }

    function setSlippage(uint256 _bps) external onlyOwner {
        if (_bps > MAX_SLIPPAGE_BPS) revert SlippageTooHigh();
        slippageBps = _bps;
        emit SlippageUpdated(_bps);
    }

    function depositTokens(uint256 _amount) external onlyOwner {
        if (_amount == 0) revert InvalidAmount();
        bool success = token.transferFrom(msg.sender, address(this), _amount);
        if (!success) revert TransferFailed();
    }

    // ============ View Functions ============

    function getDEXInfo(uint256 _dexId) external view returns (
        string memory name, address router_, bool enabled, bool hasPool, uint256 poolId, uint256 weight
    ) {
        if (_dexId > 3) revert InvalidDEXId();
        return (dexes[_dexId].name, dexes[_dexId].router, dexes[_dexId].enabled, dexHasPool[_dexId], dexHasPool[_dexId] ? dexToPoolId[_dexId] : 0, dexes[_dexId].weight);
    }

    function getAllDEXs() external view returns (
        string[4] memory names, address[4] memory routers, bool[4] memory enabled, bool[4] memory hasPools, uint256[4] memory weights
    ) {
        for (uint256 i = 0; i < 4; i++) {
            names[i] = dexes[i].name;
            routers[i] = dexes[i].router;
            enabled[i] = dexes[i].enabled;
            hasPools[i] = dexHasPool[i];
            weights[i] = dexes[i].weight;
        }
    }

    function getPoolCount() external view returns (uint256) { return pools.length; }

    function getPoolInfo(uint256 _poolId) external view returns (
        string memory dexName, address pairAddress, uint256 tokenAmount, uint256 ethAmount, uint256 lpTokens, uint256 createdAt, bool active
    ) {
        if (_poolId >= pools.length) revert InvalidAmount();
        LiquidityPool storage p = pools[_poolId];
        return (dexes[p.dexId].name, p.pairAddress, p.tokenAmount, p.ethAmount, p.lpTokens, p.createdAt, p.active);
    }

    function getStats() external view returns (
        uint256 totalPools_, uint256 activePools_, uint256 totalTokens_, uint256 totalETH_, uint256 tokenBalance_, uint256 pendingBNB_
    ) {
        return (pools.length, activePools, totalTokensInPools, totalETHInPools, token.balanceOf(address(this)), pendingBNB);
    }

    /**
     * @notice FIX: receive revierte si sender no es treasury (evita BNB huérfano)
     */
    receive() external payable {
        if (msg.sender != treasury) revert NotTreasury();
        pendingBNB += msg.value;
        emit BNBReceived(msg.sender, msg.value);
        if (autoDistributeEnabled && pendingBNB >= minAutoDistribute && activePools > 0) {
            _autoDistribute();
        }
    }
}
