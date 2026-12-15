// SPDX-License-Identifier: MIT
use anyhow::{Context, Result};
use serde::Deserialize;
use std::path::PathBuf;

#[derive(Debug, Clone, Default, Deserialize)]
pub struct StablecoinDeployment {
    /// lUSD CDP token and its companion contracts. Nested so the legacy
    /// top-level DEX fields stay untouched.
    #[serde(rename = "lUSD", default)]
    pub lusd: String,
    #[serde(default)]
    pub vault: String,
    #[serde(default)]
    pub tcol: String,
    #[serde(rename = "tcolOracle", default)]
    pub tcol_oracle: String,
    #[serde(rename = "nativeOracle", default)]
    pub native_oracle: String,
    #[serde(rename = "pair_lUSD_weth", default)]
    pub pair_lusd_weth: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Deployments {
    #[serde(rename = "chainId")]
    pub chain_id: u64,
    #[serde(rename = "rpcUrl")]
    pub rpc_url: String,
    pub factory: String,
    pub router: String,
    pub weth: String,
    #[serde(rename = "pair_kUSDC_kUSDT")]
    pub pair_kusdc_kusdt: String,
    pub kusdc: Option<String>,
    #[serde(rename = "kUSDC")]
    pub kusdc_upper: Option<String>,
    #[serde(rename = "kUSDT")]
    pub kusdt_upper: Option<String>,
    #[serde(default)]
    pub tcol: String,
    #[serde(rename = "tcolOracle", default)]
    pub tcol_oracle: String,
    #[serde(rename = "nativeOracle", default)]
    pub native_oracle: String,
    #[serde(default)]
    pub vault: String,
    #[serde(rename = "launchFactory", default)]
    pub launch_factory: Option<String>,
    #[serde(rename = "stableFactory", default)]
    pub stable_factory: Option<String>,
    #[serde(rename = "stablePair", default)]
    pub stable_pair: Option<String>,
    #[serde(default)]
    pub stablecoin: Option<StablecoinDeployment>,
}

impl Deployments {
    pub fn kusdc_address(&self) -> String {
        self.kusdc_upper
            .clone()
            .or_else(|| self.kusdc.clone())
            .unwrap_or_default()
            .to_lowercase()
    }

    pub fn kusdt_address(&self) -> String {
        self.kusdt_upper.clone().unwrap_or_default().to_lowercase()
    }

    /// Legacy Vault-minted token kept for older deployment files.
    pub fn kusd_address(&self) -> String {
        self.kusdt_address()
    }

    /// lUSD from the nested stablecoin deployment, or an empty string when the
    /// deployment does not include a CDP yet.
    pub fn stable_lusd_address(&self) -> String {
        self.stablecoin
            .as_ref()
            .map(|s| s.lusd.trim().to_lowercase())
            .filter(|s| !s.is_empty())
            .unwrap_or_default()
    }

    /// Point the Vault, collateral, and oracle fields at the nested lUSD CDP
    /// when one is present. DEX fields are not modified.
    pub fn apply_stablecoin_overrides(&mut self) {
        let Some(stable) = self.stablecoin.clone() else {
            return;
        };
        if !stable.vault.trim().is_empty() {
            self.vault = stable.vault;
        }
        if !stable.tcol.trim().is_empty() {
            self.tcol = stable.tcol;
        }
        if !stable.tcol_oracle.trim().is_empty() {
            self.tcol_oracle = stable.tcol_oracle;
        }
        if !stable.native_oracle.trim().is_empty() {
            self.native_oracle = stable.native_oracle;
        }
    }
}

#[derive(Debug, Clone)]
pub struct Config {
    pub rpc_url: String,
    pub deployments_path: PathBuf,
    pub database_path: PathBuf,
    pub api_addr: String,
    pub cors_origin: String,
    pub start_block: u64,
    pub confirmations: u64,
    pub batch_blocks: u64,
    pub poll_secs: u64,
}

fn env_u64(name: &str, default: u64) -> u64 {
    std::env::var(name)
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .unwrap_or(default)
}

fn api_addr() -> String {
    if let Ok(addr) = std::env::var("API_ADDR") {
        let addr = addr.trim();
        if !addr.is_empty() {
            return addr.to_string();
        }
    }
    if let Ok(port) = std::env::var("PORT") {
        let port = port.trim();
        if !port.is_empty() {
            return format!("0.0.0.0:{port}");
        }
    }
    "127.0.0.1:8080".to_string()
}

impl Config {
    pub fn from_env() -> Self {
        Self {
            rpc_url: std::env::var("RPC_URL")
                .unwrap_or_else(|_| "https://rpc.testnet.qms.finance".to_string()),
            deployments_path: PathBuf::from(
                std::env::var("DEPLOYMENTS_PATH")
                    .unwrap_or_else(|_| "../deployments/qms-testnet.json".to_string()),
            ),
            database_path: PathBuf::from(
                std::env::var("DATABASE_PATH").unwrap_or_else(|_| "indexer.db".to_string()),
            ),
            api_addr: api_addr(),
            cors_origin: std::env::var("CORS_ORIGIN")
                .unwrap_or_else(|_| "http://localhost:5173,http://127.0.0.1:5173".to_string()),
            start_block: env_u64("START_BLOCK", 85800),
            confirmations: env_u64("CONFIRMATIONS", 2),
            batch_blocks: env_u64("BATCH_BLOCKS", 50),
            poll_secs: env_u64("POLL_SECS", 5),
        }
    }

    pub fn load_deployments(&self) -> Result<Deployments> {
        let text = std::fs::read_to_string(&self.deployments_path)
            .with_context(|| format!("reading {}", self.deployments_path.display()))?;
        let dep: Deployments = serde_json::from_str(&text)?;
        Ok(dep)
    }
}
