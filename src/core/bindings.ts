// Generated from crates/protocol by `npm run bindings`. Do not edit.

export type Request = { "cmd": "app_info" } | { "cmd": "preview_start", upstream: number, };

export type Commands = { app_info: AppInfo, preview_start: PreviewStarted, };

export type Stream = "tick";

export type Streams = { tick: Tick, };

export type AppInfo = { version: string, os: string, arch: string, data_dir: string, };

export type PreviewStarted = { port: number, };

export type Tick = { count: number, };
