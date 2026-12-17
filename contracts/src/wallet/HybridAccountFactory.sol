// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Create2} from "@openzeppelin/contracts/utils/Create2.sol";
import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {IMLDSAVerifier} from "mldsa-solidity/IMLDSAVerifier.sol";
import {HybridAccount} from "./HybridAccount.sol";

/// @title Counterfactual factory for Liber Wallet accounts.
/// @notice The account address is derived from both owner keys, so it can be
///         shown to the user before the first UserOperation deploys it.
contract HybridAccountFactory {
    IEntryPoint public immutable entryPoint;
    IMLDSAVerifier public immutable verifier;
    uint256 public immutable rotationDelay;

    constructor(IEntryPoint anEntryPoint, IMLDSAVerifier aVerifier, uint256 aRotationDelay) {
        require(address(anEntryPoint) != address(0), "factory: zero EntryPoint");
        require(address(aVerifier) != address(0), "factory: zero verifier");
        entryPoint = anEntryPoint;
        verifier = aVerifier;
        rotationDelay = aRotationDelay;
    }

    function getSalt(address ecdsaOwner, bytes calldata mlPublicKey) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(ecdsaOwner, keccak256(mlPublicKey)));
    }

    function getAddress(address ecdsaOwner, bytes calldata mlPublicKey) public view returns (address) {
        return Create2.computeAddress(
            getSalt(ecdsaOwner, mlPublicKey),
            keccak256(_creationCode(ecdsaOwner, mlPublicKey))
        );
    }

    function createAccount(address ecdsaOwner, bytes calldata mlPublicKey)
        public
        returns (HybridAccount account)
    {
        address predicted = getAddress(ecdsaOwner, mlPublicKey);
        if (predicted.code.length > 0) return HybridAccount(payable(predicted));

        account = new HybridAccount{salt: getSalt(ecdsaOwner, mlPublicKey)}(
            entryPoint,
            verifier,
            ecdsaOwner,
            mlPublicKey,
            rotationDelay
        );
        require(address(account) == predicted, "factory: address mismatch");
    }

    function _creationCode(address ecdsaOwner, bytes calldata mlPublicKey)
        internal
        view
        returns (bytes memory)
    {
        return abi.encodePacked(
            type(HybridAccount).creationCode,
            abi.encode(entryPoint, verifier, ecdsaOwner, mlPublicKey, rotationDelay)
        );
    }
}
