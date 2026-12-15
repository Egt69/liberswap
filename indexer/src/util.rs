// SPDX-License-Identifier: MIT
use alloy::primitives::{keccak256, B256, U256};

pub fn topic_u256(topic_hex: &str) -> U256 {
    let t = topic_hex.trim_start_matches("0x");
    let padded = format!("{:0>64}", t);
    U256::from_str_radix(&padded, 16).unwrap_or(U256::ZERO)
}

pub fn topic_address(topic_hex: &str) -> String {
    let t = topic_hex.trim_start_matches("0x");
    let last40 = if t.len() >= 40 { &t[t.len() - 40..] } else { t };
    format!("0x{}", last40.to_lowercase())
}

pub fn data_words(data_hex: &str) -> Vec<U256> {
    let d = data_hex.trim_start_matches("0x");
    if d.is_empty() {
        return Vec::new();
    }
    d.as_bytes()
        .chunks(64)
        .map(|chunk| {
            let s = std::str::from_utf8(chunk).unwrap_or("");
            U256::from_str_radix(s, 16).unwrap_or(U256::ZERO)
        })
        .collect()
}

pub fn word_address(word: U256) -> String {
    let hex = format!("{word:#x}");
    let h = hex.trim_start_matches("0x");
    let padded = format!("{:0>64}", h);
    format!("0x{}", &padded[padded.len() - 40..])
}

pub fn event_topic(signature: &str) -> String {
    keccak256(signature.as_bytes()).encode_hex()
}

pub fn parse_u256(s: &str) -> U256 {
    s.parse::<U256>().unwrap_or(U256::ZERO)
}

pub fn format_units(raw: &str, decimals: u8) -> String {
    let value = parse_u256(raw);
    let dec = decimals as usize;
    if dec == 0 {
        return value.to_string();
    }
    let divisor = U256::from(10u64).pow(U256::from(dec as u64));
    let whole = value / divisor;
    let frac = value % divisor;
    let mut frac_str = frac.to_string();
    while frac_str.len() < dec {
        frac_str = format!("0{frac_str}");
    }
    let trimmed = frac_str.trim_end_matches('0');
    if trimmed.is_empty() {
        whole.to_string()
    } else {
        format!("{whole}.{trimmed}")
    }
}

pub fn b256_hex(value: B256) -> String {
    value.encode_hex()
}

trait EncodeHex {
    fn encode_hex(self) -> String;
}

impl EncodeHex for B256 {
    fn encode_hex(self) -> String {
        format!("{self:#x}")
    }
}
