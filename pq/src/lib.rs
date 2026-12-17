//! ML-DSA-44 primitives exposed to Liber Wallet through WASM.
//! Nothing here invents cryptography: all signing and verification is done by
//! the RustCrypto `ml-dsa` crate (FIPS 204 final).

use ml_dsa::{
    EncodedVerifyingKey, MlDsa44, Seed, Signature, SigningKey, VerifyingKey,
    signature::Keypair,
};
use wasm_bindgen::prelude::*;

fn to_seed(bytes: &[u8]) -> Result<Seed, JsValue> {
    bytes
        .try_into()
        .map_err(|_| JsValue::from_str("ML-DSA-44 seed must be exactly 32 bytes"))
}

/// Derive the 1312-byte ML-DSA-44 public key from a 32-byte seed.
#[wasm_bindgen(js_name = keygenFromSeed)]
pub fn keygen_from_seed(seed: &[u8]) -> Result<Vec<u8>, JsValue> {
    let seed = to_seed(seed)?;
    let signing = SigningKey::<MlDsa44>::from_seed(&seed);
    Ok(signing.verifying_key().encode().as_slice().to_vec())
}

/// Sign a 32-byte digest with the pure, deterministic ML-DSA-44 scheme and an
/// empty context, matching the Solidity verifier's message format.
#[wasm_bindgen(js_name = signDigest)]
pub fn sign_digest(seed: &[u8], digest: &[u8]) -> Result<Vec<u8>, JsValue> {
    if digest.len() != 32 {
        return Err(JsValue::from_str("message digest must be exactly 32 bytes"));
    }
    let seed = to_seed(seed)?;
    let signing = SigningKey::<MlDsa44>::from_seed(&seed);
    let signature = signing
        .expanded_key()
        .sign_deterministic(digest, &[])
        .map_err(|_| JsValue::from_str("ML-DSA-44 signing failed"))?;
    Ok(signature.encode().as_slice().to_vec())
}

/// Verify a 2420-byte signature against a 1312-byte public key.
#[wasm_bindgen(js_name = verifySignature)]
pub fn verify_signature(public_key: &[u8], digest: &[u8], signature: &[u8]) -> bool {
    if digest.len() != 32 {
        return false;
    }
    let encoded_key = match EncodedVerifyingKey::<MlDsa44>::try_from(public_key) {
        Ok(key) => key,
        Err(_) => return false,
    };
    let signature = match Signature::<MlDsa44>::try_from(signature) {
        Ok(signature) => signature,
        Err(_) => return false,
    };
    let verifying = VerifyingKey::<MlDsa44>::decode(&encoded_key);
    verifying.verify_with_context(digest, &[], &signature)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_sizes_and_round_trip() {
        let seed = [7u8; 32];
        let public_key = keygen_from_seed(&seed).unwrap();
        let digest = [9u8; 32];
        let signature = sign_digest(&seed, &digest).unwrap();
        assert_eq!(public_key.len(), 1312);
        assert_eq!(signature.len(), 2420);
        assert!(verify_signature(&public_key, &digest, &signature));
        let mut wrong = digest;
        wrong[0] ^= 1;
        assert!(!verify_signature(&public_key, &wrong, &signature));
    }
}
