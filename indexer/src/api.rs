// SPDX-License-Identifier: MIT
use alloy::primitives::U256;
use axum::{
    extract::{Path, Query, Request, State},
    http::{
        header::{ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_METHODS, ACCESS_CONTROL_ALLOW_ORIGIN},
        Method, StatusCode,
    },
    middleware::Next,
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

use crate::config::Deployments;
use crate::db::{self, SharedDb, VaultRow};
use crate::util::{format_units, parse_u256};

#[derive(Clone)]
pub struct AppState {
    pub db: SharedDb,
    pub deployments: Deployments,
    pub tcol_decimals: u8,
    pub cors_origin: String,
}

type ApiResult = Result<Json<Value>, Response>;

fn err(status: StatusCode, msg: &str) -> Response {
    (status, Json(json!({ "error": msg }))).into_response()
}

fn pow10(exp: u64) -> U256 {
    U256::from(10u64).pow(U256::from(exp))
}

fn value18(amount: U256, decimals: u8, price8: U256) -> Option<U256> {
    if decimals <= 18 {
        let scale = pow10((18 - decimals) as u64);
        amount.checked_mul(price8)?.checked_mul(scale).map(|v| v / U256::from(100_000_000u64))
    } else {
        amount.checked_mul(price8).map(|v| v / pow10((decimals - 10) as u64))
    }
}

fn price_for_value(value18_amt: U256, amount: U256, decimals: u8) -> Option<U256> {
    if amount == U256::ZERO {
        return None;
    }
    if decimals <= 18 {
        let denom = amount.checked_mul(pow10((18 - decimals) as u64))?;
        value18_amt.checked_mul(U256::from(100_000_000u64)).map(|v| v / denom)
    } else {
        value18_amt.checked_mul(pow10((decimals - 10) as u64)).map(|v| v / amount)
    }
}

fn token_decimals(addr: &str, state: &AppState, conn: &rusqlite::Connection) -> Option<u8> {
    let a = addr.to_lowercase();
    if a == state.deployments.kusdc_address() || a == state.deployments.kusdt_address() {
        Some(18)
    } else if a == state.deployments.tcol.to_lowercase() {
        Some(state.tcol_decimals)
    } else if a == state.deployments.kusd_address().to_lowercase()
        || a == state.deployments.stable_lusd_address()
        || a == state.deployments.weth.to_lowercase()
    {
        Some(18)
    } else if let Some(meta) = db::get_token_metadata(conn, &a) {
        meta.decimals.and_then(|d| u8::try_from(d).ok())
    } else {
        None
    }
}

fn vault_json(conn: &rusqlite::Connection, row: &VaultRow, state: &AppState) -> Value {
    let mut prices: HashMap<String, U256> = HashMap::new();
    if let Ok(list) = db::list_prices(conn) {
        for p in list {
            prices.insert(p.asset, parse_u256(&p.price_usd8));
        }
    }
    let tcol_amt = parse_u256(&row.tcol_amount);
    let native_amt = parse_u256(&row.native_amount);
    let debt = parse_u256(&row.debt_amount);
    let threshold: U256 = db::get_meta(conn, "liquidation_threshold_bps")
        .and_then(|s| s.parse::<U256>().ok())
        .unwrap_or(U256::from(13000u64));

    let (value_opt, tcol_val_opt, native_val_opt) = match (prices.get("tcol"), prices.get("native")) {
        (Some(tp), Some(np)) => {
            let tv = value18(tcol_amt, state.tcol_decimals, *tp);
            let nv = value18(native_amt, 18, *np);
            (tv.and_then(|a| nv.map(|b| a + b)), tv, nv)
        }
        _ => (None, None, None),
    };

    let ratio_opt: Option<U256> = match (value_opt, debt) {
        (_, d) if d == U256::ZERO => None,
        (Some(v), d) => v.checked_mul(U256::from(10000u64)).map(|x| x / d),
        _ => None,
    };
    let is_liquidatable = match (ratio_opt, debt) {
        (_, d) if d == U256::ZERO => false,
        (Some(r), _) => r < threshold,
        _ => false,
    };

    let (liq_tcol, liq_native): (Option<U256>, Option<U256>) = if debt == U256::ZERO {
        (None, None)
    } else if let (Some(tv), Some(nv)) = (tcol_val_opt, native_val_opt) {
        let required = debt.checked_mul(threshold).map(|x| x / U256::from(10000u64));
        match required {
            Some(req) => {
                let lt = if req <= nv {
                    Some(U256::ZERO)
                } else if tcol_amt == U256::ZERO {
                    None
                } else {
                    price_for_value(req - nv, tcol_amt, state.tcol_decimals)
                };
                let ln = if req <= tv {
                    Some(U256::ZERO)
                } else if native_amt == U256::ZERO {
                    None
                } else {
                    price_for_value(req - tv, native_amt, 18)
                };
                (lt, ln)
            }
            None => (None, None),
        }
    } else {
        (None, None)
    };

    json!({
        "owner": row.owner,
        "tcol_amount": row.tcol_amount,
        "tcol_amount_formatted": format_units(&row.tcol_amount, state.tcol_decimals),
        "native_amount": row.native_amount,
        "native_amount_formatted": format_units(&row.native_amount, 18),
        "debt_amount": row.debt_amount,
        "debt_amount_formatted": format_units(&row.debt_amount, 18),
        "collateral_value_usd18": value_opt.map(|v| v.to_string()),
        "collateral_ratio_bps": ratio_opt.map(|v| v.to_string()),
        "liquidation_threshold_bps": threshold.to_string(),
        "is_liquidatable": is_liquidatable,
        "liquidation_price_tcol_usd8": liq_tcol.map(|v| v.to_string()),
        "liquidation_price_native_usd8": liq_native.map(|v| v.to_string()),
        "prices_available": value_opt.is_some(),
        "updated_block": row.updated_block,
    })
}

fn pair_json(info: &db::PairInfo, state: &AppState, conn: &rusqlite::Connection) -> Value {
    let d0 = token_decimals(&info.token0, state, conn);
    let d1 = token_decimals(&info.token1, state, conn);
    json!({
        "pair": info.pair,
        "token0": info.token0,
        "token1": info.token1,
        "factory": info.factory,
        "created_block": info.created_block,
        "reserve0": info.reserve0,
        "reserve0_formatted": match (&info.reserve0, d0) { (Some(r), Some(d)) => Some(format_units(r, d)), _ => None },
        "reserve1": info.reserve1,
        "reserve1_formatted": match (&info.reserve1, d1) { (Some(r), Some(d)) => Some(format_units(r, d)), _ => None },
        "token0_decimals": d0,
        "token1_decimals": d1,
        "reserve_block": info.reserve_block,
    })
}

fn block_timestamp(conn: &rusqlite::Connection, block: i64) -> Option<i64> {
    conn.query_row("SELECT timestamp FROM blocks WHERE block_number = ?1", rusqlite::params![block], |r| r.get::<_, Option<i64>>(0))
        .ok()
        .flatten()
}

fn direct_price_usd8(addr: &str, state: &AppState, conn: &rusqlite::Connection) -> Option<(U256, String)> {
    let a = addr.to_lowercase();
    let prices = db::list_prices(conn).unwrap_or_default();
    let find_asset = |asset: &str| -> Option<U256> {
        prices.iter().find(|p| p.asset == asset).map(|p| parse_u256(&p.price_usd8))
    };
    if a == state.deployments.tcol.to_lowercase() {
        return find_asset("tcol").map(|p| (p, "oracle_mock".to_string()));
    }
    if a == state.deployments.weth.to_lowercase() {
        return find_asset("native").map(|p| (p, "oracle_mock".to_string()));
    }
    if a == state.deployments.kusdc_address()
        || a == state.deployments.kusdt_address()
        || a == state.deployments.kusd_address().to_lowercase()
        || a == state.deployments.stable_lusd_address()
    {
        return Some((U256::from(100_000_000u64), "assumed_1usd".to_string()));
    }
    None
}

fn adjusted_amount(amount: U256, decimals: u8) -> Option<U256> {
    if decimals <= 18 {
        amount.checked_mul(pow10((18 - decimals) as u64))
    } else {
        Some(amount / pow10((decimals - 18) as u64))
    }
}

fn derived_price_usd8(known_price: U256, known_reserve: U256, known_dec: u8, other_reserve: U256, other_dec: u8) -> Option<U256> {
    let adj_known = adjusted_amount(known_reserve, known_dec)?;
    let adj_other = adjusted_amount(other_reserve, other_dec)?;
    if adj_other == U256::ZERO {
        return None;
    }
    known_price.checked_mul(adj_known).map(|v| v / adj_other)
}

fn pair_prices(
    info: &db::PairInfo,
    state: &AppState,
    conn: &rusqlite::Connection,
) -> (Option<(U256, String)>, Option<(U256, String)>, Option<U256>) {
    let d0 = token_decimals(&info.token0, state, conn);
    let d1 = token_decimals(&info.token1, state, conn);
    let r0 = info.reserve0.as_ref().map(|s| parse_u256(s));
    let r1 = info.reserve1.as_ref().map(|s| parse_u256(s));
    let direct0 = direct_price_usd8(&info.token0, state, conn);
    let direct1 = direct_price_usd8(&info.token1, state, conn);

    let final0 = match (&direct0, &direct1, r0, r1, d0, d1) {
        (Some(p), _, _, _, _, _) => Some(p.clone()),
        (None, Some(p1), Some(rv0), Some(rv1), Some(dd0), Some(dd1)) => {
            derived_price_usd8(p1.0, rv1, dd1, rv0, dd0).map(|v| (v, "pair_spot".to_string()))
        }
        _ => None,
    };
    let final1 = match (&direct1, &direct0, r0, r1, d0, d1) {
        (Some(p), _, _, _, _, _) => Some(p.clone()),
        (None, Some(p0), Some(rv0), Some(rv1), Some(dd0), Some(dd1)) => {
            derived_price_usd8(p0.0, rv0, dd0, rv1, dd1).map(|v| (v, "pair_spot".to_string()))
        }
        _ => None,
    };

    let liquidity = match (&final0, &final1, r0, r1, d0, d1) {
        (Some(p0), Some(p1), Some(rv0), Some(rv1), Some(dd0), Some(dd1)) => {
            match (value18(rv0, dd0, p0.0), value18(rv1, dd1, p1.0)) {
                (Some(a), Some(b)) => Some(a + b),
                _ => None,
            }
        }
        _ => None,
    };
    (final0, final1, liquidity)
}

fn token_json(addr: &str, state: &AppState, conn: &rusqlite::Connection) -> Value {
    let a = addr.to_lowercase();
    let meta = db::get_token_metadata(conn, &a);
    let decimals = token_decimals(&a, state, conn);
    let price: Option<(U256, String)> = match direct_price_usd8(&a, state, conn) {
        Some(p) => Some(p),
        None => {
            let mut found: Option<(U256, String)> = None;
            if let Ok(pairs) = db::list_pairs(conn) {
                for pair in &pairs {
                    if pair.token0.to_lowercase() != a && pair.token1.to_lowercase() != a {
                        continue;
                    }
                    let (p0, p1, _) = pair_prices(pair, state, conn);
                    if pair.token0.to_lowercase() == a {
                        found = p0;
                    } else {
                        found = p1;
                    }
                    if found.is_some() {
                        break;
                    }
                }
            }
            found
        }
    };
    let holders_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM token_balances WHERE token = ?1", rusqlite::params![a], |r| r.get(0))
        .unwrap_or(0);
    json!({
        "address": a,
        "name": meta.as_ref().and_then(|m| m.name.clone()).filter(|s| !s.is_empty()),
        "symbol": meta.as_ref().and_then(|m| m.symbol.clone()).filter(|s| !s.is_empty()),
        "decimals": decimals,
        "total_supply": meta.as_ref().and_then(|m| m.total_supply.clone()),
        "price_usd8": price.as_ref().map(|p| p.0.to_string()),
        "price_source": price.as_ref().map(|p| p.1.clone()),
        "holders_count": holders_count,
        "updated_block": meta.as_ref().map(|m| m.updated_block),
    })
}

fn decimal_ratio_scaled18(numer: U256, denom: U256, dec_numer: u8, dec_denom: u8) -> Option<U256> {
    if denom == U256::ZERO {
        return None;
    }
    let exp: i64 = 18 + dec_denom as i64 - dec_numer as i64;
    if exp >= 0 {
        numer.checked_mul(pow10(exp as u64)).map(|v| v / denom)
    } else {
        let den2 = denom.checked_mul(pow10((-exp) as u64))?;
        if den2 == U256::ZERO {
            None
        } else {
            Some(numer / den2)
        }
    }
}

fn swap_price_scaled18(s: &db::SwapRow, dec0: u8, dec1: u8) -> Option<U256> {
    let a0in = parse_u256(&s.amount0_in);
    let a1in = parse_u256(&s.amount1_in);
    let a0out = parse_u256(&s.amount0_out);
    let a1out = parse_u256(&s.amount1_out);
    if a0in > U256::ZERO && a1out > U256::ZERO {
        decimal_ratio_scaled18(a1out, a0in, dec1, dec0)
    } else if a1in > U256::ZERO && a0out > U256::ZERO {
        decimal_ratio_scaled18(a1in, a0out, dec1, dec0)
    } else {
        None
    }
}

fn spot_price_scaled18(info: &db::PairInfo, state: &AppState, conn: &rusqlite::Connection) -> Option<U256> {
    let d0 = token_decimals(&info.token0, state, conn)?;
    let d1 = token_decimals(&info.token1, state, conn)?;
    let r0 = parse_u256(info.reserve0.as_deref().unwrap_or("0"));
    let r1 = parse_u256(info.reserve1.as_deref().unwrap_or("0"));
    decimal_ratio_scaled18(r1, r0, d1, d0)
}

fn signed_bps_change(current: Option<U256>, reference: Option<U256>) -> Option<String> {
    let cur = current?;
    let refv = reference?;
    if refv == U256::ZERO {
        return None;
    }
    if cur >= refv {
        let diff = cur - refv;
        Some(format!("+{}", diff * U256::from(10000u64) / refv))
    } else {
        let diff = refv - cur;
        Some(format!("-{}", diff * U256::from(10000u64) / refv))
    }
}

async fn health(State(state): State<AppState>) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    let last = db::get_meta(&conn, "last_processed_block").unwrap_or_else(|| "0".to_string());
    Ok(Json(json!({ "status": "ok", "last_processed_block": last })))
}

async fn list_pairs(State(state): State<AppState>) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    match db::list_pairs(&conn) {
        Ok(list) => {
            let items: Vec<Value> = list.iter().map(|p| pair_json(p, &state, &conn)).collect();
            Ok(Json(json!({ "pairs": items })))
        }
        Err(e) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
    }
}

async fn get_pair(State(state): State<AppState>, Path(addr): Path<String>) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    match db::get_pair(&conn, &addr.to_lowercase()) {
        Ok(Some(info)) => Ok(Json(pair_json(&info, &state, &conn))),
        Ok(None) => Err(err(StatusCode::NOT_FOUND, "pair not found")),
        Err(e) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
    }
}

#[derive(Deserialize)]
struct SwapsQuery {
    limit: Option<i64>,
}

async fn get_swaps(
    State(state): State<AppState>,
    Path(addr): Path<String>,
    Query(q): Query<SwapsQuery>,
) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    let pair = addr.to_lowercase();
    if db::get_pair(&conn, &pair).ok().flatten().is_none() {
        return Err(err(StatusCode::NOT_FOUND, "pair not found"));
    }
    let limit = q.limit.unwrap_or(100).clamp(1, 1000);
    match db::list_swaps(&conn, &pair, limit) {
        Ok(list) => {
            let items: Vec<Value> = list
                .iter()
                .map(|s| {
                    json!({
                        "block_number": s.block_number,
                        "timestamp": s.timestamp,
                        "tx_hash": s.tx_hash,
                        "log_index": s.log_index,
                        "sender": s.sender,
                        "to": s.to_addr,
                        "amount0_in": s.amount0_in,
                        "amount1_in": s.amount1_in,
                        "amount0_out": s.amount0_out,
                        "amount1_out": s.amount1_out,
                    })
                })
                .collect();
            Ok(Json(json!({ "pair": pair, "swaps": items })))
        }
        Err(e) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
    }
}

async fn get_volume(State(state): State<AppState>, Path(addr): Path<String>) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    let pair = addr.to_lowercase();
    let info = match db::get_pair(&conn, &pair) {
        Ok(Some(i)) => i,
        Ok(None) => return Err(err(StatusCode::NOT_FOUND, "pair not found")),
        Err(e) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
    };
    match db::swap_volume(&conn, &pair) {
        Ok((v0, v1, count)) => {
            let d0 = token_decimals(&info.token0, &state, &conn);
            let d1 = token_decimals(&info.token1, &state, &conn);
            Ok(Json(json!({
                "pair": pair,
                "token0": info.token0,
                "token1": info.token1,
                "volume_token0_raw": v0,
                "volume_token0_formatted": d0.map(|d| format_units(&v0, d)),
                "volume_token1_raw": v1,
                "volume_token1_formatted": d1.map(|d| format_units(&v1, d)),
                "swap_count": count,
                "note": "volume = swap in + swap out per token",
            })))
        }
        Err(e) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
    }
}

async fn get_supply(State(state): State<AppState>) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    match db::get_supply(&conn) {
        Ok((supply, block)) => Ok(Json(json!({
            "token": "lUSD",
            "address": state.deployments.stable_lusd_address(),
            "total_supply": supply,
            "total_supply_formatted": format_units(&supply, 18),
            "updated_block": block,
        }))),
        Err(e) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
    }
}

async fn list_vaults(State(state): State<AppState>) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    match db::list_vaults(&conn) {
        Ok(list) => {
            let items: Vec<Value> = list.iter().map(|v| vault_json(&conn, v, &state)).collect();
            Ok(Json(json!({ "vaults": items })))
        }
        Err(e) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
    }
}

async fn get_vault(State(state): State<AppState>, Path(addr): Path<String>) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    match db::get_vault(&conn, &addr.to_lowercase()) {
        Ok(Some(row)) => Ok(Json(vault_json(&conn, &row, &state))),
        Ok(None) => Err(err(StatusCode::NOT_FOUND, "vault not found")),
        Err(e) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
    }
}

async fn get_prices(State(state): State<AppState>) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    match db::list_prices(&conn) {
        Ok(list) => {
            let items: Vec<Value> = list
                .iter()
                .map(|p| json!({ "asset": p.asset, "price_usd8": p.price_usd8, "updated_at": p.updated_at, "block_number": p.block_number }))
                .collect();
            Ok(Json(json!({ "prices": items })))
        }
        Err(e) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
    }
}

async fn get_stats(State(state): State<AppState>) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    let last = db::get_meta(&conn, "last_processed_block").unwrap_or_else(|| "0".to_string());
    let supply = db::get_supply(&conn).unwrap_or_else(|_| ("0".to_string(), None));
    Ok(Json(json!({
        "chain_id": state.deployments.chain_id,
        "last_processed_block": last,
        "pairs": db::count_table(&conn, "pairs").unwrap_or(0),
        "swaps": db::count_table(&conn, "swaps").unwrap_or(0),
        "vaults": db::count_table(&conn, "vaults").unwrap_or(0),
        "raw_logs": db::count_table(&conn, "raw_logs").unwrap_or(0),
        "lusd_total_supply": supply.0,
    })))
}

fn window_stats(
    swaps: &[db::SwapRow],
    now_ts: i64,
    secs: i64,
    dec0: Option<u8>,
    dec1: Option<u8>,
    price0: Option<U256>,
    price1: Option<U256>,
    current_spot: Option<U256>,
    initial_spot: Option<U256>,
    created_ts: Option<i64>,
) -> Value {
    let start = now_ts - secs;
    let in_window: Vec<&db::SwapRow> = swaps
        .iter()
        .filter(|s| s.timestamp.map(|t| t > start && t <= now_ts).unwrap_or(false))
        .collect();
    let makers: HashSet<String> = in_window.iter().map(|s| s.sender.to_lowercase()).collect();
    let mut vol0 = U256::ZERO;
    let mut vol1 = U256::ZERO;
    for s in &in_window {
        vol0 += parse_u256(&s.amount0_in) + parse_u256(&s.amount0_out);
        vol1 += parse_u256(&s.amount1_in) + parse_u256(&s.amount1_out);
    }
    let volume_usd18 = match (price0, price1, dec0, dec1) {
        (Some(p0), Some(p1), Some(d0), Some(d1)) => match (value18(vol0, d0, p0), value18(vol1, d1, p1)) {
            (Some(a), Some(b)) => Some(a + b),
            _ => None,
        },
        _ => None,
    };

    // Price change: ref = last swap price at/before window start, else first in window.
    let mut reference: Option<U256> = None;
    if let (Some(d0), Some(d1)) = (dec0, dec1) {
        for s in swaps {
            if let Some(ts) = s.timestamp {
                if ts <= start {
                    if let Some(p) = swap_price_scaled18(s, d0, d1) {
                        reference = Some(p);
                    }
                }
            }
        }
        if reference.is_none() {
            if created_ts.map(|t| t > start).unwrap_or(false) {
                // The pair was created inside this window, so the first Mint is
                // the best available window-start price. Using the first swap's
                // execution price would include its fee and impact and make a
                // fresh buy look like a price drop.
                reference = initial_spot;
            } else {
                for s in &in_window {
                    if let Some(p) = swap_price_scaled18(s, d0, d1) {
                        reference = Some(p);
                        break;
                    }
                }
            }
        }
    }

    json!({
        "txns": in_window.len() as i64,
        "makers": makers.len() as i64,
        "volume_token0_raw": vol0.to_string(),
        "volume_token0_formatted": dec0.map(|d| format_units(&vol0.to_string(), d)),
        "volume_token1_raw": vol1.to_string(),
        "volume_token1_formatted": dec1.map(|d| format_units(&vol1.to_string(), d)),
        "volume_usd18": volume_usd18.map(|v| v.to_string()),
        "price_change_bps": signed_bps_change(current_spot, reference),
    })
}

async fn get_markets(State(state): State<AppState>) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    let pairs = match db::list_pairs(&conn) {
        Ok(p) => p,
        Err(e) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
    };
    let now_ts = db::max_block_timestamp(&conn).unwrap_or(0);
    let mut rows: Vec<(Option<U256>, Value)> = Vec::new();
    for info in &pairs {
        let (p0, p1, liquidity) = pair_prices(info, &state, &conn);
        let d0 = token_decimals(&info.token0, &state, &conn);
        let d1 = token_decimals(&info.token1, &state, &conn);
        // Only the 24h window is needed; older history is represented by one
        // reference swap so /markets does not load every swap for every pair.
        let window_start = now_ts.saturating_sub(86400);
        let mut swaps = db::list_swaps_since(&conn, &info.pair, window_start).unwrap_or_default();
        if let Ok(Some(prior)) = db::last_swap_before(&conn, &info.pair, window_start) {
            swaps.insert(0, prior);
        }
        let spot = spot_price_scaled18(info, &state, &conn);
        let created_at = info.created_block.and_then(|b| block_timestamp(&conn, b));
        let initial_spot = db::first_mint_amounts(&conn, &info.pair)
            .ok()
            .flatten()
            .and_then(|(a0, a1)| match (d0, d1) {
                (Some(d0), Some(d1)) => {
                    decimal_ratio_scaled18(parse_u256(&a1), parse_u256(&a0), d1, d0)
                }
                _ => None,
            });
        let mut windows = serde_json::Map::new();
        for (label, secs) in [("5m", 300i64), ("1h", 3600), ("6h", 21600), ("24h", 86400)] {
            windows.insert(
                label.to_string(),
                window_stats(
                    &swaps,
                    now_ts,
                    secs,
                    d0,
                    d1,
                    p0.as_ref().map(|x| x.0),
                    p1.as_ref().map(|x| x.0),
                    spot,
                    initial_spot,
                    created_at,
                ),
            );
        }
        let meta0 = db::get_token_metadata(&conn, &info.token0.to_lowercase());
        let fdv0 = match (&p0, meta0.as_ref().and_then(|m| m.total_supply.clone()), d0) {
            (Some(p), Some(supply), Some(d)) => value18(parse_u256(&supply), d, p.0),
            _ => None,
        };
        let row = json!({
            "pair": info.pair,
            "token0": token_json(&info.token0, &state, &conn),
            "token1": token_json(&info.token1, &state, &conn),
            "price_usd8": p0.as_ref().map(|p| p.0.to_string()),
            "price_source": p0.as_ref().map(|p| p.1.clone()),
            "price_token1_per_token0": spot.map(|v| format_units(&v.to_string(), 18)),
            "reserve0": info.reserve0,
            "reserve1": info.reserve1,
            "reserve0_formatted": match (&info.reserve0, d0) { (Some(r), Some(dd)) => Some(format_units(r, dd)), _ => None },
            "reserve1_formatted": match (&info.reserve1, d1) { (Some(r), Some(dd)) => Some(format_units(r, dd)), _ => None },
            "liquidity_usd18": liquidity.map(|v| v.to_string()),
            "fdv_token0_usd18": fdv0.map(|v| v.to_string()),
            "created_block": info.created_block,
            "created_at": created_at,
            "age_seconds": created_at.map(|t| now_ts - t),
            "reserve_block": info.reserve_block,
            "windows": windows,
        });
        rows.push((liquidity, row));
    }
    rows.sort_by(|a, b| match (&b.0, &a.0) {
        (Some(x), Some(y)) => x.cmp(y),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => std::cmp::Ordering::Equal,
    });
    Ok(Json(json!({ "markets": rows.into_iter().map(|(_, v)| v).collect::<Vec<Value>>() })))
}

fn tracked_token_addresses(conn: &rusqlite::Connection, state: &AppState) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let push = |s: &str, out: &mut Vec<String>| {
        let v = s.to_lowercase();
        if !v.is_empty() && !out.contains(&v) {
            out.push(v);
        }
    };
    push(&state.deployments.kusdc_address(), &mut out);
    push(&state.deployments.kusdt_address(), &mut out);
    push(&state.deployments.tcol, &mut out);
    push(&state.deployments.kusd_address(), &mut out);
    push(&state.deployments.stable_lusd_address(), &mut out);
    push(&state.deployments.weth, &mut out);
    if let Ok(metas) = db::list_token_metadata(conn) {
        for m in metas {
            push(&m.address, &mut out);
        }
    }
    if let Ok(pairs) = db::list_pairs(conn) {
        for p in pairs {
            push(&p.token0, &mut out);
            push(&p.token1, &mut out);
        }
    }
    out
}

async fn get_tokens(State(state): State<AppState>) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    let items: Vec<Value> = tracked_token_addresses(&conn, &state)
        .iter()
        .map(|a| token_json(a, &state, &conn))
        .collect();
    Ok(Json(json!({ "tokens": items })))
}

async fn get_token(State(state): State<AppState>, Path(addr): Path<String>) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    let a = addr.to_lowercase();
    let tracked = tracked_token_addresses(&conn, &state);
    if !tracked.contains(&a) {
        return Err(err(StatusCode::NOT_FOUND, "token not found"));
    }
    let pairs: Vec<Value> = db::list_pairs(&conn)
        .unwrap_or_default()
        .iter()
        .filter(|p| p.token0.to_lowercase() == a || p.token1.to_lowercase() == a)
        .map(|p| pair_json(p, &state, &conn))
        .collect();
    let holders: Vec<Value> = db::list_holders(&conn, &a, 100)
        .unwrap_or_default()
        .iter()
        .map(|h| json!({ "holder": h.holder, "balance": h.balance, "updated_block": h.updated_block }))
        .collect();
    let mut out = token_json(&a, &state, &conn);
    if let Value::Object(ref mut map) = out {
        map.insert("pairs".to_string(), Value::Array(pairs));
        map.insert("top_holders".to_string(), Value::Array(holders));
    }
    Ok(Json(out))
}

async fn get_token_holders(
    State(state): State<AppState>,
    Path(addr): Path<String>,
    Query(q): Query<SwapsQuery>,
) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    let a = addr.to_lowercase();
    if !tracked_token_addresses(&conn, &state).contains(&a) {
        return Err(err(StatusCode::NOT_FOUND, "token not found"));
    }
    let limit = q.limit.unwrap_or(100).clamp(1, 1000) as usize;
    let decimals = token_decimals(&a, &state, &conn);
    let items: Vec<Value> = db::list_holders(&conn, &a, limit)
        .unwrap_or_default()
        .iter()
        .map(|h| {
            json!({
                "holder": h.holder,
                "balance": h.balance,
                "balance_formatted": decimals.map(|d| format_units(&h.balance, d)),
                "updated_block": h.updated_block,
            })
        })
        .collect();
    Ok(Json(json!({ "token": a, "holders": items })))
}

#[derive(Deserialize)]
struct CandlesQuery {
    timeframe: Option<String>,
    limit: Option<i64>,
}

#[derive(Deserialize)]
struct TradesQuery {
    limit: Option<i64>,
    maker: Option<String>,
}

#[derive(Deserialize)]
struct SearchQuery {
    q: Option<String>,
}

fn timeframe_secs(tf: &str) -> Option<i64> {
    match tf {
        "1m" => Some(60),
        "5m" => Some(300),
        "15m" => Some(900),
        "1h" => Some(3600),
        "4h" => Some(14400),
        "1d" => Some(86400),
        _ => None,
    }
}

async fn get_liquidity_events(
    State(state): State<AppState>,
    Path(addr): Path<String>,
    Query(q): Query<TradesQuery>,
) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    let pair = addr.to_lowercase();
    if db::get_pair(&conn, &pair).ok().flatten().is_none() {
        return Err(err(StatusCode::NOT_FOUND, "pair not found"));
    }
    let limit = q.limit.unwrap_or(100).clamp(1, 1000);
    match db::list_liquidity_events(&conn, &pair, limit) {
        Ok(list) => {
            let items: Vec<Value> = list
                .iter()
                .map(|e| {
                    json!({
                        "kind": e.kind,
                        "block_number": e.block_number,
                        "timestamp": e.timestamp,
                        "tx_hash": e.tx_hash,
                        "log_index": e.log_index,
                        "sender": e.sender,
                        "to": e.to_addr,
                        "amount0": e.amount0,
                        "amount1": e.amount1,
                    })
                })
                .collect();
            Ok(Json(json!({ "pair": pair, "events": items })))
        }
        Err(e) => Err(err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
    }
}

async fn get_candles(
    State(state): State<AppState>,
    Path(addr): Path<String>,
    Query(q): Query<CandlesQuery>,
) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    let pair = addr.to_lowercase();
    let info = match db::get_pair(&conn, &pair) {
        Ok(Some(i)) => i,
        Ok(None) => return Err(err(StatusCode::NOT_FOUND, "pair not found")),
        Err(e) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
    };
    let tf_label = q.timeframe.unwrap_or_else(|| "5m".to_string());
    let secs = match timeframe_secs(&tf_label) {
        Some(s) => s,
        None => return Err(err(StatusCode::BAD_REQUEST, "invalid timeframe, use 1m 5m 15m 1h 4h 1d")),
    };
    let d0 = token_decimals(&info.token0, &state, &conn).unwrap_or(18);
    let d1 = token_decimals(&info.token1, &state, &conn).unwrap_or(18);
    let swaps = db::list_swaps_chronological(&conn, &pair).unwrap_or_default();

    struct Agg {
        open: U256,
        high: U256,
        low: U256,
        close: U256,
        vol0: U256,
        vol1: U256,
        trades: i64,
    }
    let mut buckets: BTreeMap<i64, Agg> = BTreeMap::new();
    for s in &swaps {
        let ts = match s.timestamp {
            Some(t) => t,
            None => continue,
        };
        let price = match swap_price_scaled18(s, d0, d1) {
            Some(p) => p,
            None => continue,
        };
        let bucket = ts - ts.rem_euclid(secs);
        let a0i = parse_u256(&s.amount0_in);
        let a1i = parse_u256(&s.amount1_in);
        let a0o = parse_u256(&s.amount0_out);
        let a1o = parse_u256(&s.amount1_out);
        let e = buckets.entry(bucket).or_insert(Agg {
            open: price,
            high: price,
            low: price,
            close: price,
            vol0: U256::ZERO,
            vol1: U256::ZERO,
            trades: 0,
        });
        if price > e.high {
            e.high = price;
        }
        if price < e.low {
            e.low = price;
        }
        e.close = price;
        e.vol0 += a0i + a0o;
        e.vol1 += a1i + a1o;
        e.trades += 1;
    }
    let limit = q.limit.unwrap_or(200).clamp(1, 1000) as usize;
    let skip = buckets.len().saturating_sub(limit);
    let items: Vec<Value> = buckets
        .into_iter()
        .skip(skip)
        .map(|(t, a)| {
            json!({
                "time": t,
                "open": format_units(&a.open.to_string(), 18),
                "high": format_units(&a.high.to_string(), 18),
                "low": format_units(&a.low.to_string(), 18),
                "close": format_units(&a.close.to_string(), 18),
                "volume_token0_raw": a.vol0.to_string(),
                "volume_token1_raw": a.vol1.to_string(),
                "volume_token0_formatted": format_units(&a.vol0.to_string(), d0),
                "volume_token1_formatted": format_units(&a.vol1.to_string(), d1),
                "trades": a.trades,
            })
        })
        .collect();
    Ok(Json(json!({ "pair": pair, "timeframe": tf_label, "candles": items })))
}

async fn get_trades(
    State(state): State<AppState>,
    Path(addr): Path<String>,
    Query(q): Query<TradesQuery>,
) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    let pair = addr.to_lowercase();
    let info = match db::get_pair(&conn, &pair) {
        Ok(Some(i)) => i,
        Ok(None) => return Err(err(StatusCode::NOT_FOUND, "pair not found")),
        Err(e) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string())),
    };
    let d0 = token_decimals(&info.token0, &state, &conn).unwrap_or(18);
    let d1 = token_decimals(&info.token1, &state, &conn).unwrap_or(18);
    let (p0, p1, _) = pair_prices(&info, &state, &conn);
    let maker = q.maker.map(|m| m.to_lowercase());
    let fetch_limit = if maker.is_some() { 1000 } else { q.limit.unwrap_or(100).clamp(1, 1000) };
    let swaps = db::list_swaps(&conn, &pair, fetch_limit).unwrap_or_default();
    let mut items: Vec<Value> = Vec::new();
    for s in &swaps {
        if let Some(m) = &maker {
            if s.sender.to_lowercase() != *m && s.to_addr.to_lowercase() != *m {
                continue;
            }
        }
        let a0in = parse_u256(&s.amount0_in);
        let a1in = parse_u256(&s.amount1_in);
        let a0out = parse_u256(&s.amount0_out);
        let a1out = parse_u256(&s.amount1_out);
        let (token_in, token_out, amount_in, amount_out, in_dec, in_price) =
            if a0in > U256::ZERO && a1out > U256::ZERO {
                (info.token0.clone(), info.token1.clone(), a0in, a1out, d0, p0.as_ref().map(|p| p.0))
            } else if a1in > U256::ZERO && a0out > U256::ZERO {
                (info.token1.clone(), info.token0.clone(), a1in, a0out, d1, p1.as_ref().map(|p| p.0))
            } else {
                (info.token0.clone(), info.token1.clone(), a0in, a0out, d0, p0.as_ref().map(|p| p.0))
            };
        let price_scaled = swap_price_scaled18(s, d0, d1);
        let usd18 = match (in_price, &token_in.to_lowercase()) {
            (Some(p), _) => value18(amount_in, in_dec, p),
            _ => None,
        };
        items.push(json!({
            "block_number": s.block_number,
            "timestamp": s.timestamp,
            "tx_hash": s.tx_hash,
            "log_index": s.log_index,
            "sender": s.sender,
            "to": s.to_addr,
            "token_in": token_in,
            "token_out": token_out,
            "amount_in_raw": amount_in.to_string(),
            "amount_out_raw": amount_out.to_string(),
            "amount0_in": s.amount0_in,
            "amount1_in": s.amount1_in,
            "amount0_out": s.amount0_out,
            "amount1_out": s.amount1_out,
            "price_token1_per_token0": price_scaled.map(|v| format_units(&v.to_string(), 18)),
            "usd18": usd18.map(|v| v.to_string()),
        }));
        if items.len() >= q.limit.unwrap_or(100).clamp(1, 1000) as usize {
            break;
        }
    }
    Ok(Json(json!({ "pair": pair, "trades": items })))
}

async fn get_search(State(state): State<AppState>, Query(q): Query<SearchQuery>) -> ApiResult {
    let conn = match state.db.lock() {
        Ok(c) => c,
        Err(_) => return Err(err(StatusCode::INTERNAL_SERVER_ERROR, "db lock poisoned")),
    };
    let needle = q.q.unwrap_or_default().trim().to_lowercase();
    let mut tokens: Vec<Value> = Vec::new();
    for a in tracked_token_addresses(&conn, &state) {
        let tj = token_json(&a, &state, &conn);
        let name = tj.get("name").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
        let symbol = tj.get("symbol").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
        if needle.is_empty() || a.contains(&needle) || name.contains(&needle) || symbol.contains(&needle) {
            tokens.push(tj);
        }
    }
    let pairs: Vec<Value> = db::list_pairs(&conn)
        .unwrap_or_default()
        .into_iter()
        .filter(|p| {
            if needle.is_empty()
                || p.pair.to_lowercase().contains(&needle)
                || p.token0.to_lowercase().contains(&needle)
                || p.token1.to_lowercase().contains(&needle)
            {
                return true;
            }
            for token in [&p.token0, &p.token1] {
                if let Some(m) = db::get_token_metadata(&conn, &token.to_lowercase()) {
                    for text in [m.name, m.symbol] {
                        if let Some(t) = text {
                            if t.to_lowercase().contains(&needle) {
                                return true;
                            }
                        }
                    }
                }
            }
            false
        })
        .map(|p| pair_json(&p, &state, &conn))
        .collect();
    Ok(Json(json!({ "query": needle, "tokens": tokens, "pairs": pairs })))
}

fn allowed_cors_origin(configured: &str, request_origin: Option<&str>) -> Option<String> {
    let configured = configured.trim();
    if configured == "*" {
        return Some("*".to_string());
    }
    let origin = request_origin?;
    configured
        .split(',')
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .find(|v| v.eq_ignore_ascii_case(origin))
        .map(|_| origin.to_string())
}

fn cors_headers(res: &mut Response, origin: Option<&str>) {
    let headers = res.headers_mut();
    if let Some(origin) = origin {
        if let Ok(value) = origin.parse() {
            headers.insert(ACCESS_CONTROL_ALLOW_ORIGIN, value);
            headers.insert(axum::http::header::VARY, "Origin".parse().unwrap());
        }
    }
    headers.insert(ACCESS_CONTROL_ALLOW_METHODS, "GET, OPTIONS".parse().unwrap());
    headers.insert(ACCESS_CONTROL_ALLOW_HEADERS, "content-type".parse().unwrap());
}

async fn cors(State(state): State<AppState>, req: Request, next: Next) -> Response {
    let request_origin = req
        .headers()
        .get(axum::http::header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let allowed = allowed_cors_origin(&state.cors_origin, request_origin.as_deref());
    if req.method() == Method::OPTIONS {
        let mut res = StatusCode::NO_CONTENT.into_response();
        cors_headers(&mut res, allowed.as_deref());
        return res;
    }
    let mut res = next.run(req).await;
    cors_headers(&mut res, allowed.as_deref());
    res
}

pub fn router(state: AppState) -> Router {
    let cors_state = state.clone();
    Router::new()
        .route("/health", get(health))
        .route("/pairs", get(list_pairs))
        .route("/pairs/{address}", get(get_pair))
        .route("/pairs/{address}/swaps", get(get_swaps))
        .route("/pairs/{address}/volume", get(get_volume))
        .route("/pairs/{address}/candles", get(get_candles))
        .route("/pairs/{address}/liquidity-events", get(get_liquidity_events))
        .route("/pairs/{address}/trades", get(get_trades))
        .route("/lusd/supply", get(get_supply))
        .route("/vaults", get(list_vaults))
        .route("/vaults/{address}", get(get_vault))
        .route("/prices", get(get_prices))
        .route("/stats", get(get_stats))
        .route("/markets", get(get_markets))
        .route("/tokens", get(get_tokens))
        .route("/tokens/{address}", get(get_token))
        .route("/tokens/{address}/holders", get(get_token_holders))
        .route("/search", get(get_search))
        .layer(axum::middleware::from_fn_with_state(cors_state, cors))
        .with_state(state)
}
