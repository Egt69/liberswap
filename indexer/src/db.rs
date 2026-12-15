// SPDX-License-Identifier: MIT
use anyhow::Result;
use rusqlite::{params, Connection};
use std::sync::{Arc, Mutex};

use crate::config::Deployments;
use crate::util::{data_words, event_topic, parse_u256, topic_address};

pub type SharedDb = Arc<Mutex<Connection>>;

#[derive(Debug, Clone)]
pub struct RawLog {
    pub block_number: u64,
    pub block_hash: String,
    pub tx_hash: String,
    pub log_index: u64,
    pub contract: String,
    pub topic0: String,
    pub topics: String,
    pub data: String,
}

#[derive(Debug, Clone)]
pub struct PairInfo {
    pub pair: String,
    pub token0: String,
    pub token1: String,
    pub factory: String,
    pub created_block: Option<i64>,
    pub reserve0: Option<String>,
    pub reserve1: Option<String>,
    pub reserve_block: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct SwapRow {
    pub block_number: i64,
    pub timestamp: Option<i64>,
    pub tx_hash: String,
    pub log_index: i64,
    pub sender: String,
    pub to_addr: String,
    pub amount0_in: String,
    pub amount1_in: String,
    pub amount0_out: String,
    pub amount1_out: String,
}

#[derive(Debug, Clone)]
pub struct VaultRow {
    pub owner: String,
    pub tcol_amount: String,
    pub native_amount: String,
    pub debt_amount: String,
    pub updated_block: i64,
}

#[derive(Debug, Clone)]
pub struct PriceRow {
    pub asset: String,
    pub price_usd8: String,
    pub updated_at: i64,
    pub block_number: i64,
}

#[derive(Debug, Clone)]
pub struct TokenInfo {
    pub address: String,
    pub name: Option<String>,
    pub symbol: Option<String>,
    pub decimals: Option<i64>,
    pub total_supply: Option<String>,
    pub updated_block: i64,
}

#[derive(Debug, Clone)]
pub struct HolderRow {
    pub token: String,
    pub holder: String,
    pub balance: String,
    pub updated_block: i64,
}

pub fn upsert_token_metadata(
    conn: &Connection,
    address: &str,
    name: Option<&str>,
    symbol: Option<&str>,
    decimals: Option<i64>,
    total_supply: Option<&str>,
    updated_block: u64,
) -> Result<()> {
    conn.execute(
        "INSERT INTO token_metadata(address, name, symbol, decimals, total_supply, updated_block) VALUES(?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(address) DO UPDATE SET
           name = COALESCE(excluded.name, token_metadata.name),
           symbol = COALESCE(excluded.symbol, token_metadata.symbol),
           decimals = COALESCE(excluded.decimals, token_metadata.decimals),
           total_supply = COALESCE(excluded.total_supply, token_metadata.total_supply),
           updated_block = excluded.updated_block",
        params![address, name, symbol, decimals, total_supply, updated_block as i64],
    )?;
    Ok(())
}

pub fn get_token_metadata(conn: &Connection, address: &str) -> Option<TokenInfo> {
    conn.query_row(
        "SELECT address, name, symbol, decimals, total_supply, updated_block FROM token_metadata WHERE address = ?1",
        params![address],
        |r| {
            Ok(TokenInfo {
                address: r.get(0)?,
                name: r.get(1)?,
                symbol: r.get(2)?,
                decimals: r.get(3)?,
                total_supply: r.get(4)?,
                updated_block: r.get(5)?,
            })
        },
    )
    .ok()
}

pub fn list_token_metadata(conn: &Connection) -> Result<Vec<TokenInfo>> {
    let mut stmt = conn.prepare(
        "SELECT address, name, symbol, decimals, total_supply, updated_block FROM token_metadata ORDER BY address ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(TokenInfo {
            address: r.get(0)?,
            name: r.get(1)?,
            symbol: r.get(2)?,
            decimals: r.get(3)?,
            total_supply: r.get(4)?,
            updated_block: r.get(5)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn list_holders(conn: &Connection, token: &str, limit: usize) -> Result<Vec<HolderRow>> {
    let mut stmt = conn.prepare(
        "SELECT token, holder, balance, updated_block FROM token_balances
         WHERE token = ?1 AND balance != '0'",
    )?;
    let rows = stmt.query_map(params![token], |r| {
        Ok(HolderRow { token: r.get(0)?, holder: r.get(1)?, balance: r.get(2)?, updated_block: r.get(3)? })
    })?;
    let mut out: Vec<HolderRow> = Vec::new();
    for row in rows {
        out.push(row?);
    }
    out.sort_by(|a, b| parse_u256(&b.balance).cmp(&parse_u256(&a.balance)));
    out.truncate(limit);
    Ok(out)
}

/// Seed a pair row from its on-chain token0()/token1() when the factory event
/// predates the configured start block. `apply_log` keeps an empty placeholder
/// otherwise, which makes the market page unable to resolve its tokens.
pub fn upsert_discovered_pair(
    conn: &Connection,
    pair: &str,
    token0: &str,
    token1: &str,
    block_number: u64,
) -> Result<()> {
    conn.execute(
        "INSERT INTO pairs(pair, token0, token1, factory, created_block) VALUES(?1, ?2, ?3, '', NULL)
         ON CONFLICT(pair) DO UPDATE SET token0 = excluded.token0, token1 = excluded.token1
         WHERE pairs.token0 = '' OR pairs.token1 = ''",
        params![pair, token0, token1],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO reserves(pair, reserve0, reserve1, block_number) VALUES(?1, '0', '0', ?2)",
        params![pair, block_number as i64],
    )?;
    upsert_token_metadata(conn, token0, None, None, None, None, block_number)?;
    upsert_token_metadata(conn, token1, None, None, None, None, block_number)?;
    Ok(())
}

fn adjust_token_balance(
    conn: &Connection,
    token: &str,
    holder: &str,
    amount: alloy::primitives::U256,
    is_add: bool,
    block_number: u64,
) -> Result<()> {
    if holder == "0x0000000000000000000000000000000000000000" {
        return Ok(());
    }
    let current: String = conn
        .query_row(
            "SELECT balance FROM token_balances WHERE token = ?1 AND holder = ?2",
            params![token, holder],
            |r| r.get(0),
        )
        .unwrap_or_else(|_| "0".to_string());
    let cur = parse_u256(&current);
    let next = if is_add { cur + amount } else { cur.saturating_sub(amount) };
    conn.execute(
        "INSERT INTO token_balances(token, holder, balance, updated_block) VALUES(?1, ?2, ?3, ?4)
         ON CONFLICT(token, holder) DO UPDATE SET balance = excluded.balance, updated_block = excluded.updated_block",
        params![token, holder, next.to_string(), block_number as i64],
    )?;
    Ok(())
}

pub fn init_schema(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS blocks (block_number INTEGER PRIMARY KEY, block_hash TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS raw_logs (
           block_number INTEGER NOT NULL, block_hash TEXT NOT NULL, tx_hash TEXT NOT NULL,
           log_index INTEGER NOT NULL, contract TEXT NOT NULL, topic0 TEXT NOT NULL,
           topics TEXT NOT NULL, data TEXT NOT NULL,
           PRIMARY KEY (tx_hash, log_index, contract));
         CREATE TABLE IF NOT EXISTS pairs (
           pair TEXT PRIMARY KEY, token0 TEXT NOT NULL, token1 TEXT NOT NULL,
           factory TEXT NOT NULL, created_block INTEGER);
         CREATE TABLE IF NOT EXISTS reserves (
           pair TEXT PRIMARY KEY, reserve0 TEXT NOT NULL, reserve1 TEXT NOT NULL, block_number INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS swaps (
           id INTEGER PRIMARY KEY AUTOINCREMENT, pair TEXT NOT NULL, block_number INTEGER NOT NULL,
           tx_hash TEXT NOT NULL, log_index INTEGER NOT NULL, sender TEXT NOT NULL, to_addr TEXT NOT NULL,
           amount0_in TEXT NOT NULL, amount1_in TEXT NOT NULL, amount0_out TEXT NOT NULL, amount1_out TEXT NOT NULL,
           UNIQUE (tx_hash, log_index));
         CREATE TABLE IF NOT EXISTS vaults (
           owner TEXT PRIMARY KEY, tcol_amount TEXT NOT NULL, native_amount TEXT NOT NULL,
           debt_amount TEXT NOT NULL, updated_block INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS lusd_supply (id INTEGER PRIMARY KEY CHECK (id = 1), supply TEXT NOT NULL, updated_block INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS prices (
           asset TEXT PRIMARY KEY, price_usd8 TEXT NOT NULL, updated_at INTEGER NOT NULL, block_number INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS token_metadata (
           address TEXT PRIMARY KEY, name TEXT, symbol TEXT, decimals INTEGER, total_supply TEXT, updated_block INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS token_balances (
           token TEXT NOT NULL, holder TEXT NOT NULL, balance TEXT NOT NULL, updated_block INTEGER NOT NULL,
           PRIMARY KEY (token, holder));",
    )?;
    // Migration for existing databases: add blocks.timestamp if missing.
    {
        let mut stmt = conn.prepare("PRAGMA table_info(blocks)")?;
        let cols: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(1))?
            .filter_map(|r| r.ok())
            .collect();
        drop(stmt);
        if !cols.iter().any(|c| c == "timestamp") {
            conn.execute("ALTER TABLE blocks ADD COLUMN timestamp INTEGER", [])?;
        }
    }
    Ok(())
}

pub fn get_meta(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row("SELECT value FROM meta WHERE key = ?1", params![key], |r| r.get::<_, String>(0))
        .ok()
}

pub fn set_meta(conn: &Connection, key: &str, value: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO meta(key, value) VALUES(?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

pub fn reset_all(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "DELETE FROM meta; DELETE FROM blocks; DELETE FROM raw_logs; DELETE FROM pairs;
         DELETE FROM reserves; DELETE FROM swaps; DELETE FROM vaults; DELETE FROM lusd_supply; DELETE FROM prices;
         DELETE FROM token_balances; DELETE FROM token_metadata;",
    )?;
    Ok(())
}

pub fn clear_derived(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "DELETE FROM pairs; DELETE FROM reserves; DELETE FROM swaps; DELETE FROM vaults; DELETE FROM lusd_supply;
         DELETE FROM token_balances; DELETE FROM token_metadata;
         DELETE FROM meta WHERE key IN ('min_ratio_bps','liquidation_threshold_bps','liquidation_bonus_bps');",
    )?;
    Ok(())
}

pub fn rebuild_from_raw(conn: &Connection, dep: &Deployments) -> Result<usize> {
    let mut stmt = conn.prepare(
        "SELECT block_number, block_hash, tx_hash, log_index, contract, topic0, topics, data FROM raw_logs ORDER BY block_number ASC, log_index ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(RawLog {
            block_number: r.get::<_, i64>(0)? as u64,
            block_hash: r.get(1)?,
            tx_hash: r.get(2)?,
            log_index: r.get::<_, i64>(3)? as u64,
            contract: r.get(4)?,
            topic0: r.get(5)?,
            topics: r.get(6)?,
            data: r.get(7)?,
        })
    })?;
    let mut logs = Vec::new();
    for row in rows {
        logs.push(row?);
    }
    drop(stmt);
    clear_derived(conn)?;
    let count = logs.len();
    for log in &logs {
        apply_log(conn, log, dep)?;
    }
    Ok(count)
}

fn vault_amounts(conn: &Connection, owner: &str) -> (alloy::primitives::U256, alloy::primitives::U256, alloy::primitives::U256) {
    let row: Option<(String, String, String)> = conn
        .query_row(
            "SELECT tcol_amount, native_amount, debt_amount FROM vaults WHERE owner = ?1",
            params![owner],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .ok();
    match row {
        Some((a, b, c)) => (parse_u256(&a), parse_u256(&b), parse_u256(&c)),
        None => Default::default(),
    }
}

fn ensure_vault(conn: &Connection, owner: &str, block_number: u64) -> Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO vaults(owner, tcol_amount, native_amount, debt_amount, updated_block) VALUES(?1, '0', '0', '0', ?2)",
        params![owner, block_number as i64],
    )?;
    Ok(())
}

fn save_vault(
    conn: &Connection,
    owner: &str,
    tcol: alloy::primitives::U256,
    native: alloy::primitives::U256,
    debt: alloy::primitives::U256,
    block_number: u64,
) -> Result<()> {
    conn.execute(
        "INSERT INTO vaults(owner, tcol_amount, native_amount, debt_amount, updated_block) VALUES(?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(owner) DO UPDATE SET tcol_amount = excluded.tcol_amount, native_amount = excluded.native_amount,
         debt_amount = excluded.debt_amount, updated_block = excluded.updated_block",
        params![owner, tcol.to_string(), native.to_string(), debt.to_string(), block_number as i64],
    )?;
    Ok(())
}

fn update_supply(conn: &Connection, delta_add: bool, amount: alloy::primitives::U256, block_number: u64) -> Result<()> {
    let current: String = conn
        .query_row("SELECT supply FROM lusd_supply WHERE id = 1", [], |r| r.get(0))
        .unwrap_or_else(|_| "0".to_string());
    let cur = parse_u256(&current);
    let next = if delta_add { cur + amount } else { cur.saturating_sub(amount) };
    conn.execute(
        "INSERT INTO lusd_supply(id, supply, updated_block) VALUES(1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET supply = excluded.supply, updated_block = excluded.updated_block",
        params![next.to_string(), block_number as i64],
    )?;
    Ok(())
}

fn eq_addr(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

pub fn apply_log(conn: &Connection, log: &RawLog, dep: &Deployments) -> Result<()> {
    let topics: Vec<String> = serde_json::from_str(&log.topics).unwrap_or_default();
    let words = data_words(&log.data);
    let contract = log.contract.to_lowercase();
    let topic0 = log.topic0.to_lowercase();
    let sig = |s: &str| -> String { event_topic(s) };

    // Factory PairCreated (Uniswap V2 factory or StableSwap factory)
    let is_pair_factory = eq_addr(&contract, &dep.factory)
        || dep.stable_factory.as_deref().map(|f| eq_addr(&contract, f)).unwrap_or(false);
    if is_pair_factory && topic0 == sig("PairCreated(address,address,address,uint256)") {
        if topics.len() >= 3 && !words.is_empty() {
            let token0 = topic_address(&topics[1]);
            let token1 = topic_address(&topics[2]);
            let pair = crate::util::word_address(words[0]);
            conn.execute(
                "INSERT INTO pairs(pair, token0, token1, factory, created_block) VALUES(?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(pair) DO UPDATE SET token0 = excluded.token0, token1 = excluded.token1, factory = excluded.factory, created_block = excluded.created_block",
                params![pair, token0, token1, contract, log.block_number as i64],
            )?;
            conn.execute(
                "INSERT OR IGNORE INTO reserves(pair, reserve0, reserve1, block_number) VALUES(?1, '0', '0', ?2)",
                params![pair, log.block_number as i64],
            )?;
            upsert_token_metadata(conn, &token0, None, None, None, None, log.block_number)?;
            upsert_token_metadata(conn, &token1, None, None, None, None, log.block_number)?;
        }
        return Ok(());
    }

    // Pair Sync / Swap (any pair contract)
    if topic0 == sig("Sync(uint112,uint112)") && words.len() >= 2 {
        conn.execute(
            "INSERT OR IGNORE INTO pairs(pair, token0, token1, factory, created_block) VALUES(?1, '', '', '', NULL)",
            params![contract],
        )?;
        conn.execute(
            "INSERT INTO reserves(pair, reserve0, reserve1, block_number) VALUES(?1, ?2, ?3, ?4)
             ON CONFLICT(pair) DO UPDATE SET reserve0 = excluded.reserve0, reserve1 = excluded.reserve1, block_number = excluded.block_number",
            params![contract, words[0].to_string(), words[1].to_string(), log.block_number as i64],
        )?;
        return Ok(());
    }
    if topic0 == sig("Swap(address,uint256,uint256,uint256,uint256,address)") && words.len() >= 4 && topics.len() >= 3 {
        let sender = topic_address(&topics[1]);
        let to_addr = topic_address(&topics[2]);
        conn.execute(
            "INSERT OR IGNORE INTO swaps(pair, block_number, tx_hash, log_index, sender, to_addr, amount0_in, amount1_in, amount0_out, amount1_out)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                contract,
                log.block_number as i64,
                log.tx_hash,
                log.log_index as i64,
                sender,
                to_addr,
                words[0].to_string(),
                words[1].to_string(),
                words[2].to_string(),
                words[3].to_string()
            ],
        )?;
        return Ok(());
    }

    // ERC20 Transfer for tracked tokens: balances + lUSD supply.
    if topic0 == sig("Transfer(address,address,uint256)") && topics.len() >= 3 && !words.is_empty() {
        let stable_lusd = dep.stable_lusd_address();
        let tracked_deployments = eq_addr(&contract, &dep.kusdc_address())
            || eq_addr(&contract, &dep.kusdt_address())
            || eq_addr(&contract, &dep.tcol)
            || eq_addr(&contract, &stable_lusd)
            || eq_addr(&contract, &dep.weth);
        let in_pair: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pairs WHERE token0 = ?1 OR token1 = ?1",
                params![contract],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let has_meta: i64 = conn
            .query_row("SELECT COUNT(*) FROM token_metadata WHERE address = ?1", params![contract], |r| r.get(0))
            .unwrap_or(0);
        if tracked_deployments || in_pair > 0 || has_meta > 0 {
            let from = topic_address(&topics[1]);
            let to = topic_address(&topics[2]);
            let zero = "0x0000000000000000000000000000000000000000";
            adjust_token_balance(conn, &contract, &from, words[0], false, log.block_number)?;
            adjust_token_balance(conn, &contract, &to, words[0], true, log.block_number)?;
            if eq_addr(&contract, &stable_lusd) {
                if from == zero {
                    update_supply(conn, true, words[0], log.block_number)?;
                } else if to == zero {
                    update_supply(conn, false, words[0], log.block_number)?;
                }
            }
        }
        return Ok(());
    }

    // Oracle PriceUpdated -> prices table (polled refresh also updates this)
    if topic0 == sig("PriceUpdated(uint256,uint256)") && words.len() >= 2 {
        let asset = if eq_addr(&contract, &dep.tcol_oracle) {
            Some("tcol")
        } else if eq_addr(&contract, &dep.native_oracle) {
            Some("native")
        } else {
            None
        };
        if let Some(asset) = asset {
            conn.execute(
                "INSERT INTO prices(asset, price_usd8, updated_at, block_number) VALUES(?1, ?2, ?3, ?4)
                 ON CONFLICT(asset) DO UPDATE SET price_usd8 = excluded.price_usd8, updated_at = excluded.updated_at, block_number = excluded.block_number",
                params![asset, words[0].to_string(), words[1].to_string(), log.block_number as i64],
            )?;
        }
        return Ok(());
    }

    // Vault events
    if eq_addr(&contract, &dep.vault) {
        let user_from_topic = |idx: usize| -> String {
            if topics.len() > idx { topic_address(&topics[idx]) } else { String::new() }
        };
        match topic0.as_str() {
            x if x == sig("TcolDeposited(address,uint256)") => {
                let u = user_from_topic(1);
                ensure_vault(conn, &u, log.block_number)?;
                let (mut t, n, d) = vault_amounts(conn, &u);
                if !words.is_empty() { t += words[0]; }
                save_vault(conn, &u, t, n, d, log.block_number)?;
            }
            x if x == sig("NativeDeposited(address,uint256)") => {
                let u = user_from_topic(1);
                ensure_vault(conn, &u, log.block_number)?;
                let (t, mut n, d) = vault_amounts(conn, &u);
                if !words.is_empty() { n += words[0]; }
                save_vault(conn, &u, t, n, d, log.block_number)?;
            }
            x if x == sig("TcolWithdrawn(address,uint256)") => {
                let u = user_from_topic(1);
                ensure_vault(conn, &u, log.block_number)?;
                let (mut t, n, d) = vault_amounts(conn, &u);
                if !words.is_empty() { t = t.saturating_sub(words[0]); }
                save_vault(conn, &u, t, n, d, log.block_number)?;
            }
            x if x == sig("NativeWithdrawn(address,uint256)") => {
                let u = user_from_topic(1);
                ensure_vault(conn, &u, log.block_number)?;
                let (t, mut n, d) = vault_amounts(conn, &u);
                if !words.is_empty() { n = n.saturating_sub(words[0]); }
                save_vault(conn, &u, t, n, d, log.block_number)?;
            }
            x if x == sig("LusdMinted(address,uint256,uint256,uint256)")
                || x == sig("KusdMinted(address,uint256,uint256,uint256)") => {
                let u = user_from_topic(1);
                ensure_vault(conn, &u, log.block_number)?;
                let (t, n, mut d) = vault_amounts(conn, &u);
                if !words.is_empty() { d += words[0]; }
                save_vault(conn, &u, t, n, d, log.block_number)?;
            }
            x if x == sig("DebtRepaid(address,uint256)") => {
                let u = user_from_topic(1);
                ensure_vault(conn, &u, log.block_number)?;
                let (t, n, mut d) = vault_amounts(conn, &u);
                if !words.is_empty() { d = d.saturating_sub(words[0]); }
                save_vault(conn, &u, t, n, d, log.block_number)?;
            }
            x if x == sig("VaultLiquidated(address,address,uint256,uint256,uint256)") => {
                let u = user_from_topic(1);
                ensure_vault(conn, &u, log.block_number)?;
                let (mut t, mut n, mut d) = vault_amounts(conn, &u);
                if words.len() >= 3 {
                    d = d.saturating_sub(words[0]);
                    t = t.saturating_sub(words[1]);
                    n = n.saturating_sub(words[2]);
                }
                save_vault(conn, &u, t, n, d, log.block_number)?;
            }
            x if x == sig("BadDebtWrittenOff(address,uint256)") => {
                let u = user_from_topic(1);
                ensure_vault(conn, &u, log.block_number)?;
                let (t, n, mut d) = vault_amounts(conn, &u);
                if !words.is_empty() { d = d.saturating_sub(words[0]); }
                save_vault(conn, &u, t, n, d, log.block_number)?;
            }
            x if x == sig("MinCollateralRatioUpdated(uint256)") => {
                if !words.is_empty() { set_meta(conn, "min_ratio_bps", &words[0].to_string())?; }
            }
            x if x == sig("LiquidationThresholdUpdated(uint256)") => {
                if !words.is_empty() { set_meta(conn, "liquidation_threshold_bps", &words[0].to_string())?; }
            }
            x if x == sig("LiquidationBonusUpdated(uint256)") => {
                if !words.is_empty() { set_meta(conn, "liquidation_bonus_bps", &words[0].to_string())?; }
            }
            _ => {}
        }
    }
    Ok(())
}

fn pair_info_from_row(r: &rusqlite::Row) -> rusqlite::Result<PairInfo> {
    Ok(PairInfo {
        pair: r.get(0)?,
        token0: r.get(1)?,
        token1: r.get(2)?,
        factory: r.get(3)?,
        created_block: r.get(4)?,
        reserve0: r.get(5)?,
        reserve1: r.get(6)?,
        reserve_block: r.get(7)?,
    })
}

pub fn list_pairs(conn: &Connection) -> Result<Vec<PairInfo>> {
    let mut stmt = conn.prepare(
        "SELECT p.pair, p.token0, p.token1, p.factory, p.created_block, r.reserve0, r.reserve1, r.block_number
         FROM pairs p LEFT JOIN reserves r ON r.pair = p.pair ORDER BY p.created_block ASC, p.pair ASC",
    )?;
    let rows = stmt.query_map([], pair_info_from_row)?;
    let mut out = Vec::new();
    for row in rows { out.push(row?); }
    Ok(out)
}

pub fn get_pair(conn: &Connection, pair: &str) -> Result<Option<PairInfo>> {
    let mut stmt = conn.prepare(
        "SELECT p.pair, p.token0, p.token1, p.factory, p.created_block, r.reserve0, r.reserve1, r.block_number
         FROM pairs p LEFT JOIN reserves r ON r.pair = p.pair WHERE p.pair = ?1",
    )?;
    let mut rows = stmt.query(params![pair])?;
    if let Some(row) = rows.next()? {
        Ok(Some(pair_info_from_row(row)?))
    } else {
        Ok(None)
    }
}

pub fn list_swaps(conn: &Connection, pair: &str, limit: i64) -> Result<Vec<SwapRow>> {
    let mut stmt = conn.prepare(
        "SELECT s.block_number, b.timestamp, s.tx_hash, s.log_index, s.sender, s.to_addr, s.amount0_in, s.amount1_in, s.amount0_out, s.amount1_out
         FROM swaps s LEFT JOIN blocks b ON b.block_number = s.block_number
         WHERE s.pair = ?1 ORDER BY s.block_number DESC, s.log_index DESC LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![pair, limit], |r| {
        Ok(SwapRow {
            block_number: r.get(0)?,
            timestamp: r.get(1)?,
            tx_hash: r.get(2)?,
            log_index: r.get(3)?,
            sender: r.get(4)?,
            to_addr: r.get(5)?,
            amount0_in: r.get(6)?,
            amount1_in: r.get(7)?,
            amount0_out: r.get(8)?,
            amount1_out: r.get(9)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows { out.push(row?); }
    Ok(out)
}

pub fn list_swaps_chronological(conn: &Connection, pair: &str) -> Result<Vec<SwapRow>> {
    let mut stmt = conn.prepare(
        "SELECT s.block_number, b.timestamp, s.tx_hash, s.log_index, s.sender, s.to_addr, s.amount0_in, s.amount1_in, s.amount0_out, s.amount1_out
         FROM swaps s LEFT JOIN blocks b ON b.block_number = s.block_number
         WHERE s.pair = ?1 ORDER BY s.block_number ASC, s.log_index ASC",
    )?;
    let rows = stmt.query_map(params![pair], |r| {
        Ok(SwapRow {
            block_number: r.get(0)?,
            timestamp: r.get(1)?,
            tx_hash: r.get(2)?,
            log_index: r.get(3)?,
            sender: r.get(4)?,
            to_addr: r.get(5)?,
            amount0_in: r.get(6)?,
            amount1_in: r.get(7)?,
            amount0_out: r.get(8)?,
            amount1_out: r.get(9)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows { out.push(row?); }
    Ok(out)
}

/// Swaps at or after `since_ts`, oldest first. Used by /markets so the API
/// does not load the entire pool history for every pair on every request.
pub fn list_swaps_since(conn: &Connection, pair: &str, since_ts: i64) -> Result<Vec<SwapRow>> {
    let mut stmt = conn.prepare(
        "SELECT s.block_number, b.timestamp, s.tx_hash, s.log_index, s.sender, s.to_addr,
                s.amount0_in, s.amount1_in, s.amount0_out, s.amount1_out
         FROM swaps s JOIN blocks b ON b.block_number = s.block_number
         WHERE s.pair = ?1 AND b.timestamp >= ?2
         ORDER BY s.block_number ASC, s.log_index ASC",
    )?;
    let rows = stmt.query_map(params![pair, since_ts], |r| {
        Ok(SwapRow {
            block_number: r.get(0)?,
            timestamp: r.get(1)?,
            tx_hash: r.get(2)?,
            log_index: r.get(3)?,
            sender: r.get(4)?,
            to_addr: r.get(5)?,
            amount0_in: r.get(6)?,
            amount1_in: r.get(7)?,
            amount0_out: r.get(8)?,
            amount1_out: r.get(9)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows { out.push(row?); }
    Ok(out)
}

/// Latest swap strictly before `ts`, used as the 24h window price reference.
pub fn last_swap_before(conn: &Connection, pair: &str, ts: i64) -> Result<Option<SwapRow>> {
    let mut stmt = conn.prepare(
        "SELECT s.block_number, b.timestamp, s.tx_hash, s.log_index, s.sender, s.to_addr,
                s.amount0_in, s.amount1_in, s.amount0_out, s.amount1_out
         FROM swaps s JOIN blocks b ON b.block_number = s.block_number
         WHERE s.pair = ?1 AND b.timestamp < ?2
         ORDER BY s.block_number DESC, s.log_index DESC LIMIT 1",
    )?;
    let mut rows = stmt.query(params![pair, ts])?;
    if let Some(r) = rows.next()? {
        Ok(Some(SwapRow {
            block_number: r.get(0)?,
            timestamp: r.get(1)?,
            tx_hash: r.get(2)?,
            log_index: r.get(3)?,
            sender: r.get(4)?,
            to_addr: r.get(5)?,
            amount0_in: r.get(6)?,
            amount1_in: r.get(7)?,
            amount0_out: r.get(8)?,
            amount1_out: r.get(9)?,
        }))
    } else {
        Ok(None)
    }
}

pub fn max_block_timestamp(conn: &Connection) -> Option<i64> {
    conn.query_row("SELECT MAX(timestamp) FROM blocks", [], |r| r.get::<_, Option<i64>>(0))
        .ok()
        .flatten()
}

#[derive(Debug, Clone)]
pub struct LiquidityEventRow {
    pub block_number: i64,
    pub timestamp: Option<i64>,
    pub tx_hash: String,
    pub log_index: i64,
    pub sender: String,
    pub to_addr: String,
    pub amount0: String,
    pub amount1: String,
    pub kind: String,
}

pub fn list_liquidity_events(conn: &Connection, pair: &str, limit: i64) -> Result<Vec<LiquidityEventRow>> {
    let mint_topic = crate::util::event_topic("Mint(address,uint256,uint256)");
    let burn_topic = crate::util::event_topic("Burn(address,uint256,uint256,address)");
    let mut stmt = conn.prepare(
        "SELECT r.block_number, b.timestamp, r.tx_hash, r.log_index, r.topic0, r.topics, r.data
         FROM raw_logs r LEFT JOIN blocks b ON b.block_number = r.block_number
         WHERE r.contract = ?1 AND r.topic0 IN (?2, ?3)
         ORDER BY r.block_number DESC, r.log_index DESC LIMIT ?4",
    )?;
    let rows = stmt.query_map(params![pair, mint_topic, burn_topic, limit], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, Option<i64>>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, i64>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, String>(5)?,
            r.get::<_, String>(6)?,
        ))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (block_number, timestamp, tx_hash, log_index, topic0, topics_json, data) = row?;
        let topics: Vec<String> = serde_json::from_str(&topics_json).unwrap_or_default();
        let words = data_words(&data);
        let is_mint = topic0.eq_ignore_ascii_case(&mint_topic);
        let sender = topics.get(1).map(|t| topic_address(t)).unwrap_or_default();
        let to_addr = if is_mint {
            sender.clone()
        } else {
            topics.get(2).map(|t| topic_address(t)).unwrap_or_default()
        };
        out.push(LiquidityEventRow {
            block_number,
            timestamp,
            tx_hash,
            log_index,
            sender,
            to_addr,
            amount0: words.get(0).map(|w| w.to_string()).unwrap_or_else(|| "0".to_string()),
            amount1: words.get(1).map(|w| w.to_string()).unwrap_or_else(|| "0".to_string()),
            kind: if is_mint { "add".to_string() } else { "remove".to_string() },
        });
    }
    Ok(out)
}

pub fn first_mint_amounts(conn: &Connection, pair: &str) -> Result<Option<(String, String)>> {
    let mint_topic = crate::util::event_topic("Mint(address,uint256,uint256)");
    let mut stmt = conn.prepare(
        "SELECT data FROM raw_logs
         WHERE contract = ?1 AND topic0 = ?2
         ORDER BY block_number ASC, log_index ASC LIMIT 1",
    )?;
    let mut rows = stmt.query(params![pair.to_lowercase(), mint_topic])?;
    if let Some(row) = rows.next()? {
        let data: String = row.get(0)?;
        let words = data_words(&data);
        if words.len() >= 2 {
            return Ok(Some((words[0].to_string(), words[1].to_string())));
        }
    }
    Ok(None)
}

pub fn swap_volume(conn: &Connection, pair: &str) -> Result<(String, String, i64)> {
    let mut stmt = conn.prepare(
        "SELECT amount0_in, amount1_in, amount0_out, amount1_out FROM swaps WHERE pair = ?1",
    )?;
    let rows = stmt.query_map(params![pair], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?))
    })?;
    let mut v0 = alloy::primitives::U256::ZERO;
    let mut v1 = alloy::primitives::U256::ZERO;
    let mut count: i64 = 0;
    for row in rows {
        let (a0i, a1i, a0o, a1o) = row?;
        v0 += parse_u256(&a0i) + parse_u256(&a0o);
        v1 += parse_u256(&a1i) + parse_u256(&a1o);
        count += 1;
    }
    Ok((v0.to_string(), v1.to_string(), count))
}

pub fn list_vaults(conn: &Connection) -> Result<Vec<VaultRow>> {
    let mut stmt = conn.prepare(
        "SELECT owner, tcol_amount, native_amount, debt_amount, updated_block FROM vaults ORDER BY owner ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(VaultRow { owner: r.get(0)?, tcol_amount: r.get(1)?, native_amount: r.get(2)?, debt_amount: r.get(3)?, updated_block: r.get(4)? })
    })?;
    let mut out = Vec::new();
    for row in rows { out.push(row?); }
    Ok(out)
}

pub fn get_vault(conn: &Connection, owner: &str) -> Result<Option<VaultRow>> {
    let row = conn.query_row(
        "SELECT owner, tcol_amount, native_amount, debt_amount, updated_block FROM vaults WHERE owner = ?1",
        params![owner],
        |r| Ok(VaultRow { owner: r.get(0)?, tcol_amount: r.get(1)?, native_amount: r.get(2)?, debt_amount: r.get(3)?, updated_block: r.get(4)? }),
    );
    match row {
        Ok(v) => Ok(Some(v)),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub fn get_supply(conn: &Connection) -> Result<(String, Option<i64>)> {
    let row = conn.query_row("SELECT supply, updated_block FROM lusd_supply WHERE id = 1", [], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
    });
    match row {
        Ok((s, b)) => Ok((s, Some(b))),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(("0".to_string(), None)),
        Err(e) => Err(e.into()),
    }
}

pub fn list_prices(conn: &Connection) -> Result<Vec<PriceRow>> {
    let mut stmt = conn.prepare("SELECT asset, price_usd8, updated_at, block_number FROM prices ORDER BY asset ASC")?;
    let rows = stmt.query_map([], |r| {
        Ok(PriceRow { asset: r.get(0)?, price_usd8: r.get(1)?, updated_at: r.get(2)?, block_number: r.get(3)? })
    })?;
    let mut out = Vec::new();
    for row in rows { out.push(row?); }
    Ok(out)
}

pub fn count_table(conn: &Connection, table: &str) -> Result<i64> {
    let sql = format!("SELECT COUNT(*) FROM {table}");
    let n: i64 = conn.query_row(&sql, [], |r| r.get(0))?;
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::util::event_topic;

    fn dep() -> Deployments {
        Deployments {
            chain_id: 19480,
            rpc_url: String::new(),
            factory: format!("0x{}", "1".repeat(40)),
            router: String::new(),
            weth: String::new(),
            pair_kusdc_kusdt: String::new(),
            kusdc: None,
            kusdc_upper: None,
            kusdt_upper: Some(format!("0x{}", "7".repeat(40))),
            tcol: format!("0x{}", "6".repeat(40)),
            tcol_oracle: format!("0x{}", "9".repeat(40)),
            native_oracle: format!("0x{}", "a".repeat(40)),
            vault: format!("0x{}", "8".repeat(40)),
            launch_factory: None,
            stable_factory: None,
            stable_pair: None,
            stablecoin: Some(crate::config::StablecoinDeployment {
                lusd: format!("0x{}", "b".repeat(40)),
                ..Default::default()
            }),
        }
    }

    fn topic_addr(addr: &str) -> String {
        format!("0x{:0>64}", addr.trim_start_matches("0x"))
    }

    fn word_u128(v: u128) -> String {
        format!("0x{:064x}", v)
    }

    fn data2(a: &str, b: &str) -> String {
        format!("0x{}{}", a.trim_start_matches("0x"), b.trim_start_matches("0x"))
    }

    fn raw(contract: String, topic0: String, topics: Vec<String>, data: String) -> RawLog {
        RawLog {
            block_number: 1,
            block_hash: "0x00".to_string(),
            tx_hash: "0x01".to_string(),
            log_index: 0,
            contract,
            topic0,
            topics: serde_json::to_string(&topics).unwrap(),
            data,
        }
    }

    #[test]
    fn test_pair_created_decode() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let d = dep();
        let token0 = format!("0x{}", "3".repeat(40));
        let token1 = format!("0x{}", "4".repeat(40));
        let pair = format!("0x{}", "2".repeat(40));
        let sig = event_topic("PairCreated(address,address,address,uint256)");
        let log = raw(
            d.factory.clone(),
            sig.clone(),
            vec![sig, topic_addr(&token0), topic_addr(&token1)],
            data2(&topic_addr(&pair), &word_u128(1)),
        );
        apply_log(&conn, &log, &d).unwrap();
        let info = get_pair(&conn, &pair).unwrap().unwrap();
        assert_eq!(info.token0, token0);
        assert_eq!(info.token1, token1);
        assert_eq!(info.created_block, Some(1));
    }

    #[test]
    fn test_vault_deposit_mint_and_supply() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let d = dep();
        let user = format!("0x{}", "5".repeat(40));

        let sig_dep = event_topic("TcolDeposited(address,uint256)");
        apply_log(&conn, &raw(d.vault.clone(), sig_dep.clone(), vec![sig_dep, topic_addr(&user)], word_u128(150_000_000)), &d).unwrap();

        let sig_mint = event_topic("LusdMinted(address,uint256,uint256,uint256)");
        let mint_data = format!(
            "0x{:064x}{:064x}{:064x}",
            100_000_000_000_000_000u128,
            0u128,
            100_000_000_000_000_000u128
        );
        apply_log(&conn, &raw(d.vault.clone(), sig_mint.clone(), vec![sig_mint, topic_addr(&user)], mint_data), &d).unwrap();

        let sig_tr = event_topic("Transfer(address,address,uint256)");
        let zero_topic = format!("0x{:0>64}", "");
        apply_log(
            &conn,
            &raw(d.stable_lusd_address(), sig_tr.clone(), vec![sig_tr, zero_topic, topic_addr(&user)], word_u128(100_000_000_000_000_000u128)),
            &d,
        )
        .unwrap();

        let v = get_vault(&conn, &user).unwrap().unwrap();
        assert_eq!(v.tcol_amount, "150000000");
        assert_eq!(v.debt_amount, "100000000000000000");
        let (supply, _) = get_supply(&conn).unwrap();
        assert_eq!(supply, "100000000000000000");
    }
}
