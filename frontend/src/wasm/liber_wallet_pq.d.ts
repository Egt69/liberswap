/* tslint:disable */
/* eslint-disable */

/**
 * Derive the 1312-byte ML-DSA-44 public key from a 32-byte seed.
 */
export function keygenFromSeed(seed: Uint8Array | number[]): Uint8Array;

/**
 * Sign a 32-byte digest with the pure, deterministic ML-DSA-44 scheme and an
 * empty context, matching the Solidity verifier's message format.
 */
export function signDigest(seed: Uint8Array | number[], digest: Uint8Array | number[]): Uint8Array;

/**
 * Verify a 2420-byte signature against a 1312-byte public key.
 */
export function verifySignature(public_key: Uint8Array | number[], digest: Uint8Array | number[], signature: Uint8Array | number[]): boolean;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly keygenFromSeed: (a: number, b: number) => [number, number, number, number];
    readonly signDigest: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly verifySignature: (a: number, b: number, c: number, d: number, e: number, f: number) => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
