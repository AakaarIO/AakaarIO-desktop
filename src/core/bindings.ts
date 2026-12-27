// Generated from crates/protocol by `npm run bindings`. Do not edit.

export type Request = { "cmd": "app_info" } | { "cmd": "write", id: number, data: Array<string>, };

export type Commands = { app_info: AppInfo, write: null, };

export type Stream = { "stream": "tick" };

export type Streams = { tick: Tick, };

export const PROTOCOL_VERSION = 1;

export type AppInfo = { version: string, protocol: number, os: string, arch: string, data_dir: string, };

export type ErrorInfo = { code: ErrorCode, 
/**
 * For a person to read. Programs decide by the code.
 */
message: string, };

export type ErrorCode = "bad_request" | "stream_gone" | "internal";

export type Tick = { count: number, };
