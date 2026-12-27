// Generated from crates/protocol by `npm run bindings`. Do not edit.

export type Request = { "cmd": "app_info" } | { "cmd": "preview_start", upstream: number, } | { "cmd": "terminal_input", data: string, } | { "cmd": "terminal_resize", cols: number, rows: number, } | { "cmd": "terminal_ack", bytes: number, } | { "cmd": "lsp_send", message: string, } | { "cmd": "lab_report", text: string, };

export type Commands = { app_info: AppInfo, preview_start: PreviewStarted, terminal_input: null, terminal_resize: null, terminal_ack: null, lsp_send: null, lab_report: null, };

export type Stream = { "stream": "tick" } | { "stream": "terminal", cols: number, rows: number, frame_ms: number, } | { "stream": "lsp", root: string, } | { "stream": "lab_events", per_second: number, frame_ms: number, };

export type Streams = { tick: Tick, terminal: ArrayBuffer, lsp: string, lab_events: Array<LabEvent>, };

export type AppInfo = { version: string, os: string, arch: string, data_dir: string, };

export type PreviewStarted = { port: number, };

export type Tick = { count: number, };

export type LabEvent = { seq: number, sent_ms: number, kind: string, text: string, };
