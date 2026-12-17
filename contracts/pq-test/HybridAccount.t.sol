// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {EntryPoint} from "account-abstraction/contracts/core/EntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {
    SIG_VALIDATION_FAILED,
    SIG_VALIDATION_SUCCESS
} from "account-abstraction/contracts/core/Helpers.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IMLDSAVerifier, ML_DSA_44} from "mldsa-solidity/IMLDSAVerifier.sol";
import {MLDSAVerifier} from "mldsa-solidity/MLDSAVerifier.sol";
import {HybridAccount} from "../src/wallet/HybridAccount.sol";
import {HybridAccountFactory} from "../src/wallet/HybridAccountFactory.sol";

contract Receiver {
    uint256 public value;
    event Set(uint256 value);

    function set(uint256 newValue) external {
        value = newValue;
        emit Set(newValue);
    }
}

/// Uses the Rust-generated ML-DSA-44 vector whose message is the `userOpHash`
/// passed directly to validateUserOp. EntryPoint's own hash is not altered.
contract HybridAccountTest is Test {
    uint256 internal constant ECDSA_KEY = 0xA11CE;
    uint256 internal constant ROTATION_DELAY = 1 hours;

    EntryPoint internal entryPoint;
    IMLDSAVerifier internal verifier;
    HybridAccount internal account;
    HybridAccountFactory internal factory;
    Receiver internal receiver;

    bytes internal mlPublicKey;
    bytes internal mlSignature;
    bytes32 internal userOpHash;

    function setUp() public {
        entryPoint = new EntryPoint();
        verifier = new MLDSAVerifier(address(0));
        factory = new HybridAccountFactory(entryPoint, verifier, ROTATION_DELAY);
        receiver = new Receiver();

        string memory json = vm.readFile("test/vectors/ml_dsa_44_rust.json");
        mlPublicKey = vm.parseBytes(string.concat("0x", vm.parseJsonString(json, ".publicKey")));
        mlSignature = vm.parseBytes(string.concat("0x", vm.parseJsonString(json, ".signature")));
        bytes memory digest = vm.parseBytes(string.concat("0x", vm.parseJsonString(json, ".message")));
        bytes32 parsedHash;
        assembly {
            parsedHash := mload(add(digest, 0x20))
        }
        userOpHash = parsedHash;

        address ecdsaOwner = vm.addr(ECDSA_KEY);
        address predicted = factory.getAddress(ecdsaOwner, mlPublicKey);
        account = factory.createAccount(ecdsaOwner, mlPublicKey);
        require(address(account) == predicted, "counterfactual address mismatch");

        bytes memory ecdsaSignature = _ecdsa(ECDSA_KEY, userOpHash);
        PackedUserOperation memory op = _op(bytes.concat(ecdsaSignature, mlSignature));
        vm.prank(address(entryPoint));
        require(account.validateUserOp(op, userOpHash, 0) == SIG_VALIDATION_SUCCESS, "setup signature");
    }

    function _op(bytes memory signature) internal view returns (PackedUserOperation memory op) {
        op = PackedUserOperation({
            sender: address(account),
            nonce: 0,
            initCode: "",
            callData: "",
            accountGasLimits: bytes32(0),
            preVerificationGas: 0,
            gasFees: bytes32(0),
            paymasterAndData: "",
            signature: signature
        });
    }

    function _ecdsa(uint256 key, bytes32 hash) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, MessageHashUtils.toEthSignedMessageHash(hash));
        return abi.encodePacked(r, s, v);
    }

    function testValidHybridSignature() public {
        PackedUserOperation memory op = _op(bytes.concat(_ecdsa(ECDSA_KEY, userOpHash), mlSignature));
        vm.prank(address(entryPoint));
        assertEq(account.validateUserOp(op, userOpHash, 0), SIG_VALIDATION_SUCCESS);
    }

    function testWrongEcdsaFails() public {
        PackedUserOperation memory op = _op(bytes.concat(_ecdsa(ECDSA_KEY + 1, userOpHash), mlSignature));
        vm.prank(address(entryPoint));
        assertEq(account.validateUserOp(op, userOpHash, 0), SIG_VALIDATION_FAILED);
    }

    function testWrongMlDsaFails() public {
        bytes memory badMl = mlSignature;
        badMl[badMl.length - 1] ^= 0x01;
        PackedUserOperation memory op = _op(bytes.concat(_ecdsa(ECDSA_KEY, userOpHash), badMl));
        vm.prank(address(entryPoint));
        assertEq(account.validateUserOp(op, userOpHash, 0), SIG_VALIDATION_FAILED);
    }

    function testReplayOnAnotherChainIdFails() public {
        // A different chain id changes the userOpHash; the bound signature must fail.
        bytes32 otherHash = userOpHash;
        assembly {
            otherHash := xor(otherHash, 0x01)
        }
        PackedUserOperation memory op = _op(bytes.concat(_ecdsa(ECDSA_KEY, userOpHash), mlSignature));
        vm.prank(address(entryPoint));
        assertEq(account.validateUserOp(op, otherHash, 0), SIG_VALIDATION_FAILED);
    }

    function testMissingFundsPaidToEntryPoint() public {
        vm.deal(address(account), 1 ether);
        PackedUserOperation memory op = _op(bytes.concat(_ecdsa(ECDSA_KEY, userOpHash), mlSignature));
        vm.prank(address(entryPoint));
        assertEq(account.validateUserOp(op, userOpHash, 1), SIG_VALIDATION_SUCCESS);
        assertEq(entryPoint.balanceOf(address(account)), 1);
    }

    function testExecuteAndBatchOnlyFromEntryPoint() public {
        vm.expectRevert("account: not EntryPoint");
        account.execute(address(receiver), 0, abi.encodeCall(Receiver.set, (1)));

        vm.prank(address(entryPoint));
        account.execute(address(receiver), 0, abi.encodeCall(Receiver.set, (2)));
        assertEq(receiver.value(), 2);

        address[] memory dests = new address[](2);
        uint256[] memory values = new uint256[](2);
        bytes[] memory funcs = new bytes[](2);
        dests[0] = address(receiver);
        dests[1] = address(receiver);
        values[0] = 0;
        values[1] = 0;
        funcs[0] = abi.encodeCall(Receiver.set, (3));
        funcs[1] = abi.encodeCall(Receiver.set, (4));
        vm.prank(address(entryPoint));
        account.executeBatch(dests, values, funcs);
        assertEq(receiver.value(), 4);
    }

    function testRotationHasDelayAndApproval() public {
        address newOwner = vm.addr(ECDSA_KEY + 2);
        vm.expectRevert("account: not EntryPoint");
        account.scheduleRotation(newOwner, mlPublicKey);

        vm.prank(address(entryPoint));
        account.scheduleRotation(newOwner, mlPublicKey);
        assertEq(account.pendingEcdsaOwner(), newOwner);

        vm.expectRevert("account: rotation delay");
        vm.prank(address(entryPoint));
        account.finalizeRotation();

        vm.warp(block.timestamp + ROTATION_DELAY);
        vm.prank(address(entryPoint));
        account.finalizeRotation();
        assertEq(account.ecdsaOwner(), newOwner);
        assertEq(account.mlPublicKey(), mlPublicKey);
        assertFalse(account.rotationPending());
    }

    function testFuzzInvalidSignatureBytes(bytes calldata garbage) public {
        vm.assume(garbage.length < 65 + 2420);
        PackedUserOperation memory op = _op(garbage);
        vm.prank(address(entryPoint));
        assertEq(account.validateUserOp(op, userOpHash, 0), SIG_VALIDATION_FAILED);
    }

    function testVerifyGas() public {
        PackedUserOperation memory op = _op(bytes.concat(_ecdsa(ECDSA_KEY, userOpHash), mlSignature));
        uint256 before = gasleft();
        vm.prank(address(entryPoint));
        uint256 data = account.validateUserOp(op, userOpHash, 0);
        emit log_named_uint("hybrid validateUserOp gas", before - gasleft());
        assertEq(data, SIG_VALIDATION_SUCCESS);
    }

    function testSupportsInterfaceStillFalseForUnknownHash() public view {
        bytes memory wrong = bytes.concat(_ecdsa(ECDSA_KEY, userOpHash), mlSignature);
        assertEq(account.isValidSignature(bytes32(0), wrong), bytes4(0xffffffff));
    }
}
