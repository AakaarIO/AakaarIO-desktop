// Generated from crates/protocol by `npm run bindings`. Do not edit.

export type Request = { "cmd": "app_info" };

export type Commands = { app_info: AppInfo, };

export type Stream = { "stream": "tick" };

export type Streams = { tick: Tick, };

export type AppInfo = { version: string, os: string, arch: string, data_dir: string, };

export type Tick = { count: number, };
