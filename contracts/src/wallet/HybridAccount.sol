// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IEntryPoint} from "account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {
    SIG_VALIDATION_FAILED,
    SIG_VALIDATION_SUCCESS
} from "account-abstraction/contracts/core/Helpers.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IMLDSAVerifier, ML_DSA_44} from "mldsa-solidity/IMLDSAVerifier.sol";

/// @title Liber Wallet hybrid smart account
/// @notice An ERC-4337 v0.7 account whose authorization requires BOTH an ECDSA
///         signature and a standard FIPS 204 ML-DSA-44 signature over the same
///         EntryPoint userOpHash. The hash is never altered or re-encoded by
///         this account. Experimental and unaudited; testnet only.
contract HybridAccount {
    uint256 public constant ML_DSA_44_PUBLIC_KEY_BYTES = 1312;
    uint256 public constant ML_DSA_44_SIGNATURE_BYTES = 2420;
    uint256 public constant ECDSA_SIGNATURE_BYTES = 65;
    uint256 public constant MAX_BATCH = 64;

    IEntryPoint public immutable entryPoint;
    IMLDSAVerifier public immutable verifier;

    address public ecdsaOwner;
    bytes public mlPublicKey;
    uint256 public immutable rotationDelay;

    address public pendingEcdsaOwner;
    bytes public pendingMlPublicKey;
    uint256 public rotationExecuteAfter;
    bool public rotationPending;

    event HybridExecuted(address indexed target, uint256 value, bytes data);
    event RotationScheduled(address indexed newEcdsaOwner, uint256 executeAfter);
    event RotationFinalized(address indexed newEcdsaOwner);

    constructor(
        IEntryPoint anEntryPoint,
        IMLDSAVerifier aVerifier,
        address anEcdsaOwner,
        bytes memory anMlPublicKey,
        uint256 aRotationDelay
    ) {
        require(address(anEntryPoint) != address(0), "account: zero EntryPoint");
        require(address(aVerifier) != address(0), "account: zero verifier");
        require(anEcdsaOwner != address(0), "account: zero ECDSA owner");
        require(anMlPublicKey.length == ML_DSA_44_PUBLIC_KEY_BYTES, "account: wrong ML key size");
        entryPoint = anEntryPoint;
        verifier = aVerifier;
        ecdsaOwner = anEcdsaOwner;
        mlPublicKey = anMlPublicKey;
        rotationDelay = aRotationDelay;
    }

    receive() external payable {}

    function _requireFromEntryPoint() internal view {
        require(msg.sender == address(entryPoint), "account: not EntryPoint");
    }

    /// @dev ERC-4337 v0.7 validation. Both signatures cover `userOpHash`.
    function validateUserOp(
        PackedUserOperation calldata userOp,
        bytes32 userOpHash,
        uint256 missingAccountFunds
    ) external returns (uint256 validationData) {
        _requireFromEntryPoint();
        if (!_validHybrid(userOp.signature, userOpHash)) return SIG_VALIDATION_FAILED;

        if (missingAccountFunds > 0) {
            // OP-061: a value-carrying CALL is allowed only to the EntryPoint.
            (bool success,) = address(entryPoint).call{value: missingAccountFunds}("");
            require(success, "account: prefund failed");
        }
        return SIG_VALIDATION_SUCCESS;
    }

    function _validHybrid(bytes calldata signature, bytes32 userOpHash) internal view returns (bool) {
        if (signature.length != ECDSA_SIGNATURE_BYTES + ML_DSA_44_SIGNATURE_BYTES) return false;

        bytes calldata ecdsaSignature = signature[0:ECDSA_SIGNATURE_BYTES];
        bytes calldata mlSignature = signature[ECDSA_SIGNATURE_BYTES:];

        bytes32 ethHash = MessageHashUtils.toEthSignedMessageHash(userOpHash);
        if (ECDSA.recover(ethHash, ecdsaSignature) != ecdsaOwner) return false;

        // The verifier interface takes a 32-byte digest as `message`; the
        // userOpHash is passed through unchanged inside abi.encodePacked.
        return verifier.verify(ML_DSA_44, mlPublicKey, abi.encodePacked(userOpHash), mlSignature);
    }

    /// @dev isValidSignature for ERC-1271. Uses the same hybrid rule on a
    ///      plain hash so LiberSwap signMessage flows can be supported later.
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        return _validHybrid(signature, hash) ? this.isValidSignature.selector : bytes4(0xffffffff);
    }

    function execute(address dest, uint256 value, bytes calldata func) external {
        _requireFromEntryPoint();
        _call(dest, value, func);
        emit HybridExecuted(dest, value, func);
    }

    function executeBatch(address[] calldata dest, uint256[] calldata value, bytes[] calldata func)
        external
    {
        _requireFromEntryPoint();
        require(dest.length <= MAX_BATCH, "account: batch too large");
        require(dest.length == func.length, "account: wrong batch length");
        require(value.length == 0 || value.length == dest.length, "account: wrong value length");
        for (uint256 i = 0; i < dest.length; ++i) {
            uint256 amount = value.length == 0 ? 0 : value[i];
            _call(dest[i], amount, func[i]);
            emit HybridExecuted(dest[i], amount, func[i]);
        }
    }

    /// @dev Both rotation steps are executed by this account through the
    ///      EntryPoint, so they carry the account's own hybrid approval.
    function scheduleRotation(address newEcdsaOwner, bytes calldata newMlPublicKey) external {
        _requireFromEntryPoint();
        require(newEcdsaOwner != address(0), "account: zero new ECDSA owner");
        require(newMlPublicKey.length == ML_DSA_44_PUBLIC_KEY_BYTES, "account: wrong new ML key size");
        pendingEcdsaOwner = newEcdsaOwner;
        pendingMlPublicKey = newMlPublicKey;
        rotationExecuteAfter = block.timestamp + rotationDelay;
        rotationPending = true;
        emit RotationScheduled(newEcdsaOwner, rotationExecuteAfter);
    }

    function finalizeRotation() external {
        _requireFromEntryPoint();
        require(rotationPending, "account: no pending rotation");
        require(block.timestamp >= rotationExecuteAfter, "account: rotation delay");
        ecdsaOwner = pendingEcdsaOwner;
        mlPublicKey = pendingMlPublicKey;
        rotationPending = false;
        rotationExecuteAfter = 0;
        delete pendingMlPublicKey;
        emit RotationFinalized(ecdsaOwner);
    }

    function cancelRotation() external {
        _requireFromEntryPoint();
        require(rotationPending, "account: no pending rotation");
        rotationPending = false;
        rotationExecuteAfter = 0;
        delete pendingMlPublicKey;
    }

    function getDeposit() public view returns (uint256) {
        return entryPoint.balanceOf(address(this));
    }

    function addDeposit() external payable {
        entryPoint.depositTo{value: msg.value}(address(this));
    }

    function withdrawDepositTo(address payable withdrawAddress, uint256 amount) external {
        _requireFromEntryPoint();
        entryPoint.withdrawTo(withdrawAddress, amount);
    }

    function _call(address target, uint256 value, bytes memory data) internal {
        (bool success, bytes memory result) = target.call{value: value}(data);
        if (!success) {
            assembly {
                revert(add(result, 32), mload(result))
            }
        }
    }
}
