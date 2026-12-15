// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/// @notice Fixed-supply launch token. No mint function after construction.
/// No transfer tax. No blacklist. Ownership can be renounced by the owner.
contract LaunchToken is ERC20, Ownable {
    string public logoUrl;
    string public description;
    uint8 private _decimalsValue;

    constructor(
        string memory name_,
        string memory symbol_,
        uint8 decimals_,
        uint256 initialSupply,
        string memory logoUrl_,
        string memory description_
    ) ERC20(name_, symbol_) Ownable(msg.sender) {
        _decimalsValue = decimals_;
        logoUrl = logoUrl_;
        description = description_;
        _mint(msg.sender, initialSupply);
    }

    function decimals() public view override returns (uint8) {
        return _decimalsValue;
    }
}
