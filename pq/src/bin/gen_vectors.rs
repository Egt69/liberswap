//! Print one deterministic ML-DSA-44 test vector as JSON for the Foundry test.
//! The seed is fixed test data, not wallet key material.

use ml_dsa::{MlDsa44, Seed, SigningKey, signature::Keypair};

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

fn main() {
    let seed_bytes = [0x01u8; 32];
    let digest: [u8; 32] = [
        0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd,
        0xee, 0xff, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb,
        0xcc, 0xdd, 0xee, 0xff,
    ];
    let seed = Seed::from(seed_bytes);
    let signing = SigningKey::<MlDsa44>::from_seed(&seed);
    let public_key = signing.verifying_key().encode();
    let signature = signing
        .expanded_key()
        .sign_deterministic(&digest, &[])
        .expect("deterministic signing must succeed")
        .encode();

    println!("{{");
    println!("  \"scheme\": \"ML-DSA-44\",");
    println!("  \"variant\": \"FIPS 204 pure, empty context\",");
    println!("  \"seed\": \"{}\",", hex(seed.as_slice()));
    println!("  \"publicKey\": \"{}\",", hex(public_key.as_slice()));
    println!("  \"message\": \"{}\",", hex(&digest));
    println!("  \"signature\": \"{}\"", hex(signature.as_slice()));
    println!("}}");
}
