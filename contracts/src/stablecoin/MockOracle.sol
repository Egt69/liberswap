// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/access/Ownable.sol";
import "./IOracle.sol";

/// @notice Test oracle. Owner sets price manually. Not for production.
contract MockOracle is IOracle, Ownable {
    uint8 public constant decimals = 8;

    uint256 public price;
    uint256 public updatedAt;

    event PriceUpdated(uint256 price, uint256 updatedAt);

    constructor(address initialOwner, uint256 initialPrice) Ownable(initialOwner) {
        require(initialPrice > 0, "MockOracle: invalid price");
        price = initialPrice;
        updatedAt = block.timestamp;
    }

    function setPrice(uint256 newPrice) external onlyOwner {
        require(newPrice > 0, "MockOracle: invalid price");
        price = newPrice;
        updatedAt = block.timestamp;
        emit PriceUpdated(newPrice, updatedAt);
    }

    function latestPrice() external view override returns (uint256, uint256) {
        return (price, updatedAt);
    }
}
