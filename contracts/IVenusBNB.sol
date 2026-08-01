// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title IVenusBNB
 * @notice Interface del contrato vBNB de Venus Protocol en BSC
 */
interface IVenusBNB {
    function mint() external payable returns (uint256);                          // Depositar BNB → recibir vBNB
    function redeem(uint256 redeemTokens) external returns (uint256);  // vBNB → BNB
    function redeemUnderlying(uint256 redeemAmount) external returns (uint256); // Redimir cantidad exacta BNB
    function balanceOf(address owner) external view returns (uint256);          // vBNB balance
    function balanceOfUnderlying(address owner) external returns (uint256);     // BNB equivalente
    function exchangeRateStored() external view returns (uint256);             // Exchange rate
    function supplyRatePerBlock() external view returns (uint256);             // APY por bloque
}
