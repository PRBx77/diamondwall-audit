// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IDiamondWallTreasury {
    function recordSaleRevenue(uint256 bnbAmount) external;
    function recordSaleAndDeposit(address buyer, uint256 bnbAmount) external payable;
    function calculateTotalYields() external view returns (uint256);
    function getTreasuryStats() external view returns (
        uint256 totalBNBReceived,
        uint256 totalBNBInvested,
        uint256 totalYieldsGenerated,
        uint256 pendingYields
    );
}
