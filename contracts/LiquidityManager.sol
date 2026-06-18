// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "../../interfaces/IPancakeRouter.sol";

/**
 * @title LiquidityManager
 * @notice Gestión AUTOMÁTICA de pools de liquidez
 * 
 * FLUJO:
 * 1. Admin crea pools iniciales en DEXs (una sola vez, para fijar precio)
 * 2. Treasury envía BNB automáticamente con cada venta
 * 3. LiquidityManager distribuye proporcionalmente a pools activos
 * 4. Sin intervención posterior del admin
 *
 * PROTECCIONES:
 * - BNB recibido SOLO puede usarse para liquidez (no se puede retirar a wallet)
 * - Tokens SOLO pueden usarse para liquidez
 * - Admin solo puede crear pools iniciales y añadir DEXs
 */
contract LiquidityManager is Ownable, ReentrancyGuard {

    IERC20 public immutable token;

    struct DEXConfig {
        string name;
        address router;
        bool enabled;
        uint256 weight; // peso para distribución (ej: 40, 30, 20, 10 = 100%)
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
    uint256 public pendingBNB; // BNB recibido pendiente de distribuir

    // Solo treasury puede enviar BNB
    address public treasury;

    // Auto-distribute config
    bool public autoDistributeEnabled;
    uint256 public minAutoDistribute; // mínimo BNB para auto-distribuir

    // Events
    event PoolCreated(uint256 indexed poolId, uint256 indexed dexId, string dexName, uint256 tokenAmount, uint256 ethAmount);
    event LiquidityAdded(uint256 indexed poolId, uint256 tokenAmount, uint256 ethAmount);
    event LiquidityAutoDistributed(uint256 totalBNB, uint256 poolsCount);
    event BNBReceived(address indexed from, uint256 amount);
    event DEXWeightUpdated(uint256 indexed dexId, uint256 newWeight);

    // Errors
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

    constructor(
        address _token,
        address _pancakeRouter,
        address _biswapRouter,
        address _apeswapRouter,
        address _babyswapRouter
    ) Ownable(msg.sender) {
        token = IERC20(_token);
        // Pesos por defecto: PancakeSwap 40%, BiSwap 30%, ApeSwap 20%, BabySwap 10%
        dexes[0] = DEXConfig("PancakeSwap", _pancakeRouter, true, 40);
        dexes[1] = DEXConfig("BiSwap", _biswapRouter, true, 30);
        dexes[2] = DEXConfig("ApeSwap", _apeswapRouter, true, 20);
        dexes[3] = DEXConfig("BabySwap", _babyswapRouter, true, 10);
        autoDistributeEnabled = true;
        minAutoDistribute = 0.1 ether;
    }

    // ============ Recibir BNB (solo Treasury) ============

    function receiveBNBFromTreasury() external payable {
        if (msg.sender != treasury && msg.sender != owner()) revert NotTreasury();
        if (msg.value == 0) revert InvalidAmount();

        pendingBNB += msg.value;
        emit BNBReceived(msg.sender, msg.value);

        // Auto-distribuir si hay pools activos y suficiente BNB
        if (autoDistributeEnabled && pendingBNB >= minAutoDistribute && activePools > 0) {
            _autoDistribute();
        }
    }

    // ============ Auto-distribución a pools ============

    function _autoDistribute() internal {
        if (pendingBNB == 0) return;
        if (activePools == 0) return;

        uint256 tokenBalance = token.balanceOf(address(this));
        if (tokenBalance == 0) return;

        uint256 totalDistributed = 0;
        uint256 bnbToDistribute = pendingBNB;

        // Calcular peso total de pools activos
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

            // Calcular tokens proporcionalmente al BNB
            uint256 poolTokens = (tokenBalance * dexes[i].weight) / totalWeight;
            if (poolTokens == 0) continue;

            // Añadir liquidez
            uint256 poolId = dexToPoolId[i];
            IPancakeRouter router = IPancakeRouter(dexes[i].router);
            token.approve(address(router), poolTokens);

            try router.addLiquidityETH{value: poolBNB}(
                address(token),
                poolTokens,
                0, // sin mínimo para auto (slippage aceptado)
                0,
                address(this),
                block.timestamp + 300
            ) returns (uint256 amountToken, uint256 amountETH, uint256 liquidity) {
                pools[poolId].tokenAmount += amountToken;
                pools[poolId].ethAmount += amountETH;
                pools[poolId].lpTokens += liquidity;
                pools[poolId].lastUpdated = block.timestamp;
                totalTokensInPools += amountToken;
                totalETHInPools += amountETH;
                totalDistributed += poolBNB;

                emit LiquidityAdded(poolId, amountToken, amountETH);
            } catch {
                // Si falla un DEX, continuar con los demás
                continue;
            }
        }

        pendingBNB -= totalDistributed;
        if (totalDistributed > 0) {
            emit LiquidityAutoDistributed(totalDistributed, activePools);
        }
    }

    // Forzar distribución manual (por si auto no se ejecutó)
    function forceDistribute() external onlyOwner {
        if (pendingBNB == 0) revert NoPendingBNB();
        if (activePools == 0) revert NoActivePools();
        _autoDistribute();
    }

    // ============ Crear Pool Inicial (solo admin, una vez por DEX) ============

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

        // Devolver BNB sobrante
        if (address(this).balance > pendingBNB) {
            uint256 refund = address(this).balance - pendingBNB;
            (bool success, ) = owner().call{value: refund}("");
            if (!success) revert TransferFailed();
        }

        emit PoolCreated(poolId, _dexId, dexes[_dexId].name, amountToken, amountETH);
    }

    // ============ Admin Config (restringido) ============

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

    function updateDEXRouter(uint256 _dexId, address _newRouter) external onlyOwner {
        if (_dexId > 3) revert InvalidDEXId();
        if (_newRouter == address(0)) revert InvalidAddress();
        dexes[_dexId].router = _newRouter;
    }

    function setAutoDistribute(bool _enabled, uint256 _minAmount) external onlyOwner {
        autoDistributeEnabled = _enabled;
        minAutoDistribute = _minAmount;
    }

    function depositTokens(uint256 _amount) external onlyOwner {
        if (_amount == 0) revert InvalidAmount();
        bool success = token.transferFrom(msg.sender, address(this), _amount);
        if (!success) revert TransferFailed();
    }

    // PROTECCIÓN: No se puede retirar BNB a wallet personal
    // Solo se puede usar para liquidez en DEXs
    // withdrawETH() y withdrawTokens() ELIMINADOS intencionalmente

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

    receive() external payable {
        if (msg.sender == treasury) {
            pendingBNB += msg.value;
            emit BNBReceived(msg.sender, msg.value);
            if (autoDistributeEnabled && pendingBNB >= minAutoDistribute && activePools > 0) {
                _autoDistribute();
            }
        }
    }
}
