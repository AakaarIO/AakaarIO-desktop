//! Renders `src/core/bindings.ts`.

use std::path::PathBuf;

use ts_rs::{Config, TS};

use crate::{AppInfo, Commands, LabEvent, PreviewStarted, Request, Stream, Streams, Tick};

pub fn path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../src/core/bindings.ts")
}

pub fn render() -> String {
    let cfg = Config::new();
    let declarations = [
        Request::decl(&cfg),
        Commands::decl(&cfg),
        Stream::decl(&cfg),
        Streams::decl(&cfg),
        AppInfo::decl(&cfg),
        PreviewStarted::decl(&cfg),
        Tick::decl(&cfg),
        LabEvent::decl(&cfg),
    ];
    let mut out =
        String::from("// Generated from crates/protocol by `npm run bindings`. Do not edit.\n");
    for declaration in declarations {
        out.push_str("\nexport ");
        out.push_str(&declaration);
        out.push('\n');
    }
    out
}
