// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {IMLDSAVerifier, ML_DSA_44} from "mldsa-solidity/IMLDSAVerifier.sol";
import {MLDSAVerifier} from "mldsa-solidity/MLDSAVerifier.sol";

/// Checks the RustCrypto-generated vector against the Solidity verifier and
/// records the gas cost of one verification without key precomputation.
contract MldsaPhaseBTest is Test {
    IMLDSAVerifier internal verifier;
    bytes internal publicKey;
    bytes internal message;
    bytes internal signature;

    function setUp() public {
        verifier = new MLDSAVerifier(address(0));
        string memory json = vm.readFile("test/vectors/ml_dsa_44_rust.json");
        publicKey = vm.parseBytes(string.concat("0x", vm.parseJsonString(json, ".publicKey")));
        message = vm.parseBytes(string.concat("0x", vm.parseJsonString(json, ".message")));
        signature = vm.parseBytes(string.concat("0x", vm.parseJsonString(json, ".signature")));
    }

    function testRustVectorVerifies() public {
        assertTrue(verifier.verify(ML_DSA_44, publicKey, message, signature));
    }

    function testWrongMessageFails() public {
        bytes memory wrong = message;
        wrong[0] ^= 0x01;
        assertFalse(verifier.verify(ML_DSA_44, publicKey, wrong, signature));
    }

    function testWrongSignatureFails() public {
        bytes memory wrong = signature;
        wrong[wrong.length - 1] ^= 0x01;
        assertFalse(verifier.verify(ML_DSA_44, publicKey, message, wrong));
    }

    function testVerifyGas() public {
        uint256 before = gasleft();
        bool ok = verifier.verify(ML_DSA_44, publicKey, message, signature);
        uint256 used = before - gasleft();
        assertTrue(ok);
        emit log_named_uint("ML-DSA-44 verify gas (full path)", used);
        emit log_named_uint("public key bytes", publicKey.length);
        emit log_named_uint("signature bytes", signature.length);
    }
}
