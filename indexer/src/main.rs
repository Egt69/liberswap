// SPDX-License-Identifier: MIT
mod api;
mod config;
mod db;
mod util;

use alloy::primitives::{Address, U256};
use alloy::providers::{Provider, ProviderBuilder};
use alloy::rpc::types::eth::{BlockNumberOrTag, Filter};
use alloy::sol;
use anyhow::{Context, Result};
use rusqlite::params;
use std::sync::Arc;

use config::{Config, Deployments};

sol! {
    #[sol(rpc)]
    interface IERC20Meta {
        function name() external view returns (string);
        function symbol() external view returns (string);
        function decimals() external view returns (uint8);
        function totalSupply() external view returns (uint256);
    }

    #[sol(rpc)]
    interface IOracleFeed {
        function latestPrice() external view returns (uint256 price, uint256 updatedAt);
    }

    #[sol(rpc)]
    interface IUniswapV2PairLite {
        function token0() external view returns (address);
        function token1() external view returns (address);
    }
}

macro_rules! retry_rpc {
    ($expr:expr) => {{
        let mut attempt: u32 = 0;
        loop {
            match $expr.await {
                Ok(v) => break Ok(v),
                Err(e) => {
                    if attempt >= 5 {
                        break Err(anyhow::anyhow!("rpc failed after retries: {e}"));
                    }
                    attempt += 1;
                    let delay = 500u64 * (1u64 << attempt.min(10));
                    tracing::warn!(attempt, error = %e, delay_ms = delay, "rpc retry");
                    tokio::time::sleep(std::time::Duration::from_millis(delay)).await;
                }
            }
        }
    }};
}

#[derive(Clone)]
struct Ctx {
    cfg: Config,
    dep: Deployments,
    addresses: Vec<Address>,
    factory: Address,
    pair: Address,
    tcol: Address,
    lusd: Address,
    vault: Address,
    tcol_oracle: Address,
    native_oracle: Address,
}

fn parse_addr(s: &str) -> Result<Address> {
    s.parse::<Address>().with_context(|| format!("invalid address {s}"))
}

async fn header_info<P: Provider>(provider: &P, number: u64) -> Result<(String, u64)> {
    let block = retry_rpc!(provider.get_block_by_number(BlockNumberOrTag::Number(number)))?
        .ok_or_else(|| anyhow::anyhow!("missing block {number}"))?;
    Ok((block.header.hash.to_string(), block.header.timestamp))
}

async fn refresh_prices<P: Provider>(provider: &P, db: &db::SharedDb, ctx: &Ctx, block_number: u64) -> Result<()> {
    let mut updates: Vec<(&str, U256, U256)> = Vec::new();

    if ctx.tcol_oracle != Address::ZERO {
        let oracle = IOracleFeed::new(ctx.tcol_oracle, provider);
        match retry_rpc!(oracle.latestPrice().call()) {
            Ok(v) => {
                let (price, updated): (U256, U256) = v.into();
                updates.push(("tcol", price, updated));
            }
            Err(e) => tracing::warn!(error = %e, "tCOL oracle refresh skipped"),
        }
    }
    if ctx.native_oracle != Address::ZERO {
        let oracle = IOracleFeed::new(ctx.native_oracle, provider);
        match retry_rpc!(oracle.latestPrice().call()) {
            Ok(v) => {
                let (price, updated): (U256, U256) = v.into();
                updates.push(("native", price, updated));
            }
            Err(e) => tracing::warn!(error = %e, "native oracle refresh skipped"),
        }
    }
    if updates.is_empty() {
        return Ok(());
    }

    let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
    for (asset, price, updated) in updates {
        conn.execute(
            "INSERT INTO prices(asset, price_usd8, updated_at, block_number) VALUES(?1, ?2, ?3, ?4)
             ON CONFLICT(asset) DO UPDATE SET price_usd8 = excluded.price_usd8, updated_at = excluded.updated_at, block_number = excluded.block_number",
            params![asset, price.to_string(), updated.to_i64(), block_number as i64],
        )?;
    }
    Ok(())
}

async fn refresh_token_metadata<P: Provider>(provider: &P, db: &db::SharedDb, ctx: &Ctx) -> Result<()> {
    let mut addrs: Vec<Address> = Vec::new();
    let push_addr = |s: &str, out: &mut Vec<Address>| {
        if let Ok(a) = s.parse::<Address>() {
            if !out.contains(&a) {
                out.push(a);
            }
        }
    };
    push_addr(&ctx.dep.kusdc_address(), &mut addrs);
    push_addr(&ctx.dep.kusdt_address(), &mut addrs);
    push_addr(&ctx.dep.tcol, &mut addrs);
    push_addr(&ctx.dep.stable_lusd_address(), &mut addrs);
    push_addr(&ctx.dep.weth, &mut addrs);
    {
        let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
        if let Ok(pairs) = db::list_pairs(&conn) {
            for p in pairs {
                if !p.token0.is_empty() {
                    push_addr(&p.token0, &mut addrs);
                }
                if !p.token1.is_empty() {
                    push_addr(&p.token1, &mut addrs);
                }
            }
        }
    }

    let updated_block: u64 = {
        let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
        db::get_meta(&conn, "last_processed_block")
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0)
    };

    for addr in addrs {
        let key = addr.to_string().to_lowercase();
        let existing = {
            let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
            db::get_token_metadata(&conn, &key)
        };
        let token = IERC20Meta::new(addr, provider);

        let name_owned: Option<String> = match existing.as_ref().and_then(|e| e.name.clone()).filter(|s| !s.is_empty()) {
            Some(v) => Some(v),
            None => match retry_rpc!(token.name().call()) {
                Ok(v) => Some(v),
                Err(_) => None,
            },
        };
        let symbol_owned: Option<String> = match existing.as_ref().and_then(|e| e.symbol.clone()).filter(|s| !s.is_empty()) {
            Some(v) => Some(v),
            None => match retry_rpc!(token.symbol().call()) {
                Ok(v) => Some(v),
                Err(_) => None,
            },
        };
        let decimals_i64: Option<i64> = match existing.as_ref().and_then(|e| e.decimals) {
            Some(v) => Some(v),
            None => match retry_rpc!(token.decimals().call()) {
                Ok(v) => Some(v as i64),
                Err(_) => None,
            },
        };
        let supply_owned: Option<String> = match retry_rpc!(token.totalSupply().call()) {
            Ok(v) => Some(v.to_string()),
            Err(_) => None,
        };

        let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
        db::upsert_token_metadata(
            &conn,
            &key,
            name_owned.as_deref(),
            symbol_owned.as_deref(),
            decimals_i64,
            supply_owned.as_deref(),
            updated_block,
        )?;
    }
    Ok(())
}

trait ToI64 {
    fn to_i64(self) -> i64;
}
impl ToI64 for U256 {
    fn to_i64(self) -> i64 {
        self.to_string().parse::<i64>().unwrap_or(i64::MAX)
    }
}

async fn discover_unknown_pairs<P: Provider>(
    provider: &P,
    db: &db::SharedDb,
    logs: &[db::RawLog],
) -> Result<()> {
    let sync_topic = crate::util::event_topic("Sync(uint112,uint112)");
    let swap_topic = crate::util::event_topic("Swap(address,uint256,uint256,uint256,uint256,address)");

    let mut candidates: Vec<(Address, u64)> = Vec::new();
    {
        let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
        for raw in logs {
            if !raw.topic0.eq_ignore_ascii_case(&sync_topic)
                && !raw.topic0.eq_ignore_ascii_case(&swap_topic)
            {
                continue;
            }
            let Ok(addr) = raw.contract.parse::<Address>() else {
                continue;
            };
            let needs_lookup = match db::get_pair(&conn, &raw.contract) {
                Ok(Some(p)) => p.token0.is_empty() || p.token1.is_empty(),
                Ok(None) => true,
                Err(_) => false,
            };
            if needs_lookup && !candidates.iter().any(|(a, _)| *a == addr) {
                candidates.push((addr, raw.block_number));
            }
        }
    }

    for (addr, block_number) in candidates {
        let pair = IUniswapV2PairLite::new(addr, provider);
        let token0 = match retry_rpc!(pair.token0().call()) {
            Ok(v) => v,
            Err(e) => {
                tracing::warn!(pair = %addr, error = %e, "could not read pair token0");
                continue;
            }
        };
        let token1 = match retry_rpc!(pair.token1().call()) {
            Ok(v) => v,
            Err(e) => {
                tracing::warn!(pair = %addr, error = %e, "could not read pair token1");
                continue;
            }
        };
        if token0 == Address::ZERO || token1 == Address::ZERO {
            tracing::warn!(pair = %addr, "pair returned a zero token address");
            continue;
        }
        let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
        db::upsert_discovered_pair(
            &conn,
            &addr.to_string().to_lowercase(),
            &token0.to_string().to_lowercase(),
            &token1.to_string().to_lowercase(),
            block_number,
        )?;
        tracing::info!(pair = %addr, %token0, %token1, "seeded pair tokens from contract");
    }
    Ok(())
}

async fn process_once<P: Provider>(provider: &P, db: &db::SharedDb, ctx: &Ctx) -> Result<u64> {
    // QMS has explicit finality (docs): only process finalized blocks.
    // Fall back to latest-minus-confirmations if the finalized tag is unavailable.
    let finalized: Option<u64> = retry_rpc!(provider.get_block_by_number(BlockNumberOrTag::Finalized))
        .ok()
        .flatten()
        .map(|b| b.header.number);
    let target: u64 = match finalized {
        Some(n) => n,
        None => {
            let latest: u64 = retry_rpc!(provider.get_block_number())?;
            if latest <= ctx.cfg.confirmations {
                return Ok(0);
            }
            latest - ctx.cfg.confirmations
        }
    };

    // Current last processed block.
    let mut last: u64 = {
        let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
        db::get_meta(&conn, "last_processed_block")
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or_else(|| ctx.cfg.start_block.saturating_sub(1))
    };

    // Reorg check on the last processed block.
    if last >= ctx.cfg.start_block {
        let stored: Option<String> = {
            let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
            conn.query_row("SELECT block_hash FROM blocks WHERE block_number = ?1", params![last as i64], |r| r.get(0)).ok()
        };
        let (canonical, canonical_ts) = header_info(provider, last).await?;
        match stored {
            None => {
                let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
                conn.execute(
                    "INSERT OR IGNORE INTO blocks(block_number, block_hash, timestamp) VALUES(?1, ?2, ?3)",
                    params![last as i64, canonical, canonical_ts as i64],
                )?;
            }
            Some(stored_hash) if stored_hash.eq_ignore_ascii_case(&canonical) => {}
            Some(_) => {
                // Walk back to the fork point (last matching block). The floor
                // block itself must also be checked: a reorg can reach it.
                let floor = ctx.cfg.start_block;
                let mut fork = last;
                let mut resync_floor = false;
                while fork > floor {
                    fork -= 1;
                    let (canon_at, canon_ts) = header_info(provider, fork).await?;
                    let stored_at: Option<String> = {
                        let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
                        conn.query_row("SELECT block_hash FROM blocks WHERE block_number = ?1", params![fork as i64], |r| r.get(0)).ok()
                    };
                    match stored_at {
                        None => {
                            let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
                            conn.execute("INSERT OR IGNORE INTO blocks(block_number, block_hash, timestamp) VALUES(?1, ?2, ?3)", params![fork as i64, canon_at, canon_ts as i64])?;
                            break;
                        }
                        Some(s) if s.eq_ignore_ascii_case(&canon_at) => break,
                        Some(_) => continue,
                    }
                }

                if fork == floor {
                    let (canon_at, canon_ts) = header_info(provider, floor).await?;
                    let stored_at: Option<String> = {
                        let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
                        conn.query_row("SELECT block_hash FROM blocks WHERE block_number = ?1", params![floor as i64], |r| r.get(0)).ok()
                    };
                    match stored_at {
                        None => {
                            let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
                            conn.execute("INSERT OR IGNORE INTO blocks(block_number, block_hash, timestamp) VALUES(?1, ?2, ?3)", params![floor as i64, canon_at, canon_ts as i64])?;
                        }
                        Some(s) if s.eq_ignore_ascii_case(&canon_at) => {}
                        Some(_) => resync_floor = true,
                    }
                }

                let remove_from = if resync_floor { floor } else { fork.saturating_add(1) };
                tracing::warn!(last, remove_from, resync_floor, "reorg detected, rebuilding derived state");
                let mut conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
                let tx = conn.transaction()?;
                tx.execute("DELETE FROM raw_logs WHERE block_number >= ?1", params![remove_from as i64])?;
                tx.execute("DELETE FROM blocks WHERE block_number >= ?1", params![remove_from as i64])?;
                tx.commit()?;
                drop(conn);
                {
                    let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
                    let n = db::rebuild_from_raw(&conn, &ctx.dep)?;
                    let new_last = remove_from.saturating_sub(1);
                    db::set_meta(&conn, "last_processed_block", &new_last.to_string())?;
                    tracing::info!(new_last, replayed_logs = n, "rebuilt after reorg");
                }
                last = remove_from.saturating_sub(1);
            }
        }
    }

    let mut processed: u64 = 0;
    while last < target {
        let from = last + 1;
        let to = std::cmp::min(target, last + ctx.cfg.batch_blocks.max(1));

        let mut filter_addrs = ctx.addresses.clone();
        {
            let conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
            if let Ok(pairs) = db::list_pairs(&conn) {
                for p in pairs {
                    for s in [&p.pair, &p.token0, &p.token1] {
                        if let Ok(a) = s.parse::<Address>() {
                            if !filter_addrs.contains(&a) {
                                filter_addrs.push(a);
                            }
                        }
                    }
                }
            }
        }
        let filter = Filter::new()
            .from_block(from)
            .to_block(to)
            .address(filter_addrs.clone());
        let logs = retry_rpc!(provider.get_logs(&filter))?;

        let mut headers: Vec<(u64, String, u64)> = Vec::new();
        for n in from..=to {
            let (hash, ts) = header_info(provider, n).await?;
            headers.push((n, hash, ts));
        }

        let mut raw_logs: Vec<db::RawLog> = Vec::new();
        for log in &logs {
            let block_number = log.block_number.unwrap_or(from);
            let block_hash = log.block_hash.map(|h| h.to_string()).unwrap_or_default();
            let tx_hash = log.transaction_hash.map(|h| h.to_string()).unwrap_or_default();
            let log_index = log.log_index.unwrap_or(0);
            let topics: Vec<String> = log.inner.topics().iter().map(|t| format!("{t:#x}")).collect();
            let topic0 = topics.first().cloned().unwrap_or_default();
            let data = format!("0x{}", hex_encode(&log.inner.data.data.to_vec()));
            raw_logs.push(db::RawLog {
                block_number,
                block_hash,
                tx_hash,
                log_index,
                contract: log.inner.address.to_string().to_lowercase(),
                topic0,
                topics: serde_json::to_string(&topics)?,
                data,
            });
        }

        discover_unknown_pairs(provider, db, &raw_logs).await?;

        {
            let mut conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
            let tx = conn.transaction()?;
            for (n, h, ts) in &headers {
                tx.execute(
                    "INSERT INTO blocks(block_number, block_hash, timestamp) VALUES(?1, ?2, ?3) ON CONFLICT(block_number) DO UPDATE SET block_hash = excluded.block_hash, timestamp = excluded.timestamp",
                    params![*n as i64, h, *ts as i64],
                )?;
            }
            for raw in &raw_logs {
                tx.execute(
                    "INSERT OR IGNORE INTO raw_logs(block_number, block_hash, tx_hash, log_index, contract, topic0, topics, data)
                     VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![raw.block_number as i64, raw.block_hash, raw.tx_hash, raw.log_index as i64, raw.contract, raw.topic0, raw.topics, raw.data],
                )?;
                db::apply_log(&tx, raw, &ctx.dep)?;
            }
            db::set_meta(&tx, "last_processed_block", &to.to_string())?;
            tx.commit()?;
        }

        // Second pass: a pair created inside this batch needs its Mint/Sync and
        // token Transfer logs from the same blocks. Those logs were not in the
        // first filter because the pair and its token were not known yet.
        {
            let pair_created_topic = crate::util::event_topic("PairCreated(address,address,address,uint256)");
            let mut extra_addrs: Vec<Address> = Vec::new();
            for raw in &raw_logs {
                if !raw.topic0.eq_ignore_ascii_case(&pair_created_topic) {
                    continue;
                }
                let topics: Vec<String> = serde_json::from_str(&raw.topics).unwrap_or_default();
                let words = crate::util::data_words(&raw.data);
                let mut candidates: Vec<String> = Vec::new();
                if topics.len() >= 3 {
                    candidates.push(crate::util::topic_address(&topics[1]));
                    candidates.push(crate::util::topic_address(&topics[2]));
                }
                if let Some(w) = words.first() {
                    candidates.push(crate::util::word_address(*w));
                }
                for c in candidates {
                    if let Ok(a) = c.parse::<Address>() {
                        if !filter_addrs.contains(&a) && !extra_addrs.contains(&a) {
                            extra_addrs.push(a);
                        }
                    }
                }
            }
            if !extra_addrs.is_empty() {
                let mut filter2_addrs = filter_addrs.clone();
                filter2_addrs.extend(extra_addrs.iter().cloned());
                let filter2 = Filter::new()
                    .from_block(from)
                    .to_block(to)
                    .address(filter2_addrs);
                let logs2 = retry_rpc!(provider.get_logs(&filter2))?;
                let mut raw_logs2: Vec<db::RawLog> = Vec::new();
                for log in &logs2 {
                    let block_number = log.block_number.unwrap_or(from);
                    let block_hash = log.block_hash.map(|h| h.to_string()).unwrap_or_default();
                    let tx_hash = log.transaction_hash.map(|h| h.to_string()).unwrap_or_default();
                    let log_index = log.log_index.unwrap_or(0);
                    let topics: Vec<String> = log.inner.topics().iter().map(|t| format!("{t:#x}")).collect();
                    let topic0 = topics.first().cloned().unwrap_or_default();
                    let data = format!("0x{}", hex_encode(&log.inner.data.data.to_vec()));
                    raw_logs2.push(db::RawLog {
                        block_number,
                        block_hash,
                        tx_hash,
                        log_index,
                        contract: log.inner.address.to_string().to_lowercase(),
                        topic0,
                        topics: serde_json::to_string(&topics)?,
                        data,
                    });
                }
                discover_unknown_pairs(provider, db, &raw_logs2).await?;
                let mut conn = db.lock().map_err(|_| anyhow::anyhow!("db lock poisoned"))?;
                let tx = conn.transaction()?;
                let mut inserted_count: usize = 0;
                for raw in &raw_logs2 {
                    let inserted = tx.execute(
                        "INSERT OR IGNORE INTO raw_logs(block_number, block_hash, tx_hash, log_index, contract, topic0, topics, data)
                         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                        params![raw.block_number as i64, raw.block_hash, raw.tx_hash, raw.log_index as i64, raw.contract, raw.topic0, raw.topics, raw.data],
                    )?;
                    if inserted > 0 {
                        inserted_count += 1;
                        db::apply_log(&tx, raw, &ctx.dep)?;
                    }
                }
                tx.commit()?;
                tracing::info!(from, to, extra_logs = inserted_count, "second pass for new pairs");
            }
        }

        tracing::info!(from, to, logs = raw_logs.len(), "processed batch");
        processed += to - from + 1;
        last = to;
    }

    refresh_prices(provider, db, ctx, target).await?;
    Ok(processed)
}

fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

async fn run_indexer<P: Provider + Clone + Send + Sync + 'static>(provider: P, db: db::SharedDb, ctx: Ctx) {
    let mut last_meta_refresh = std::time::Instant::now() - std::time::Duration::from_secs(3600);
    loop {
        match process_once(&provider, &db, &ctx).await {
            Ok(n) => {
                if n > 0 {
                    tracing::info!(processed_blocks = n, "batch done");
                }
            }
            Err(e) => {
                tracing::error!(error = %e, "indexer iteration failed");
            }
        }
        if last_meta_refresh.elapsed() >= std::time::Duration::from_secs(60) {
            match refresh_token_metadata(&provider, &db, &ctx).await {
                Ok(()) => {
                    last_meta_refresh = std::time::Instant::now();
                }
                Err(e) => {
                    tracing::warn!(error = %e, "token metadata refresh failed");
                    last_meta_refresh = std::time::Instant::now();
                }
            }
        }
        tokio::time::sleep(std::time::Duration::from_secs(ctx.cfg.poll_secs.max(1))).await;
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt().with_max_level(tracing::Level::INFO).init();

    let cfg = Config::from_env();
    let mut dep = cfg.load_deployments()?;
    dep.apply_stablecoin_overrides();
    tracing::info!(chain_id = dep.chain_id, "loaded deployments");

    if let Some(parent) = cfg.database_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    let conn = rusqlite::Connection::open(&cfg.database_path)
        .with_context(|| format!("open db {}", cfg.database_path.display()))?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    db::init_schema(&conn)?;

    let fingerprint = format!(
        "{}|{}|{}|{}|market-v7",
        dep.factory.to_lowercase(),
        dep.stable_lusd_address(),
        dep.vault.to_lowercase(),
        dep.pair_kusdc_kusdt.to_lowercase()
    );
    match db::get_meta(&conn, "deployment_fingerprint") {
        Some(existing) if existing != fingerprint => {
            tracing::warn!("deployment fingerprint changed, resetting indexer state");
            db::reset_all(&conn)?;
            db::set_meta(&conn, "deployment_fingerprint", &fingerprint)?;
            db::set_meta(&conn, "last_processed_block", &cfg.start_block.saturating_sub(1).to_string())?;
        }
        Some(_) => {}
        None => {
            db::set_meta(&conn, "deployment_fingerprint", &fingerprint)?;
            if db::get_meta(&conn, "last_processed_block").is_none() {
                let start = cfg.start_block.saturating_sub(1);
                db::set_meta(&conn, "last_processed_block", &start.to_string())?;
            }
        }
    }
    for (k, v) in [
        ("min_ratio_bps", "15000"),
        ("liquidation_threshold_bps", "13000"),
        ("liquidation_bonus_bps", "500"),
    ] {
        if db::get_meta(&conn, k).is_none() {
            db::set_meta(&conn, k, v)?;
        }
    }

    let shared_db: db::SharedDb = Arc::new(std::sync::Mutex::new(conn));

    let provider = ProviderBuilder::new()
        .connect_http(cfg.rpc_url.parse().context("parse rpc url")?);

    let factory = parse_addr(&dep.factory)?;
    let pair = parse_addr(&dep.pair_kusdc_kusdt)?;
    let tusdc = parse_addr(&dep.kusdc_address())?;
    let tusdt = parse_addr(&dep.kusdt_address())?;
    let weth = parse_addr(&dep.weth)?;
    let tcol = parse_addr(&dep.tcol).unwrap_or_default();
    let lusd = parse_addr(&dep.stable_lusd_address()).unwrap_or_default();
    let vault_addr = parse_addr(&dep.vault).unwrap_or_default();
    let tcol_oracle = parse_addr(&dep.tcol_oracle).unwrap_or_default();
    let native_oracle = parse_addr(&dep.native_oracle).unwrap_or_default();
    let mut addresses = vec![factory, pair, tusdc, tusdt, weth, tcol, lusd, vault_addr, tcol_oracle, native_oracle];
    if let Some(stable) = &dep.stablecoin {
        if let Ok(p) = parse_addr(&stable.pair_lusd_weth) {
            if !addresses.contains(&p) {
                addresses.push(p);
            }
        }
    }
    if let Some(lf) = &dep.launch_factory {
        if let Ok(a) = parse_addr(lf) {
            addresses.push(a);
        }
    }
    if let Some(sf) = &dep.stable_factory {
        if let Ok(a) = parse_addr(sf) {
            addresses.push(a);
        }
    }
    if let Some(sp) = &dep.stable_pair {
        if let Ok(a) = parse_addr(sp) {
            addresses.push(a);
        }
    }

    // tCOL decimals from chain (token removed from the simple deployment; default when absent).
    let tcol_decimals: u8 = if tcol == Address::ZERO {
        6
    } else {
        retry_rpc!(IERC20Meta::new(tcol, &provider).decimals().call())?
    };
    tracing::info!(tcol_decimals, "tCOL decimals");

    let ctx = Ctx {
        cfg: cfg.clone(),
        dep: dep.clone(),
        addresses,
        factory,
        pair,
        tcol,
        lusd,
        vault: vault_addr,
        tcol_oracle,
        native_oracle,
    };

    tokio::spawn(run_indexer(provider.clone(), shared_db.clone(), ctx));

    let state = api::AppState {
        db: shared_db,
        deployments: dep,
        tcol_decimals,
        cors_origin: cfg.cors_origin.clone(),
    };
    let app = api::router(state);
    let listener = tokio::net::TcpListener::bind(&cfg.api_addr).await?;
    tracing::info!(addr = %cfg.api_addr, "api listening");
    axum::serve(listener, app).await?;
    Ok(())
}
