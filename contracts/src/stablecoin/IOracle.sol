// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

/// @notice Price feed interface. Price is USD with 8 decimals.
/// A real oracle (for example Chainlink) can replace MockOracle later.
interface IOracle {
    function decimals() external view returns (uint8);

    function latestPrice() external view returns (uint256 price, uint256 updatedAt);
}
