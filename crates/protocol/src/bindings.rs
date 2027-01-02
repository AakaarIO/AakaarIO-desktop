//! Renders the TypeScript types: `src/core/bindings.ts`, and `src/lab/bindings.ts` when the
//! `lab` feature is on.

use std::path::{Path, PathBuf};

use ts_rs::{Config, TS};

use crate::{
    Account, AccountNews, AppInfo, CatalogAsk, CatalogKind, CatalogUse, Commands, Entry, EntryKind,
    ErrorCode, ErrorInfo, FileMatches, FileText, FilesChanged, GitAuthor, GitChange, GitChangeKind,
    GitChanges, GitState, LineMatch, PROTOCOL_VERSION, Project, RecentProject, Request, RunLog,
    RunState, SearchEnd, SearchQuery, SearchResults, Stream, Streams, Tick,
};

/// Every generated file and what it should contain.
pub fn files() -> Vec<(PathBuf, String)> {
    let cfg = Config::new();
    vec![
        file(
            "core",
            &[
                Request::decl(&cfg),
                Commands::decl(&cfg),
                Stream::decl(&cfg),
                Streams::decl(&cfg),
                format!("const PROTOCOL_VERSION = {PROTOCOL_VERSION};"),
                AppInfo::decl(&cfg),
                ErrorInfo::decl(&cfg),
                ErrorCode::decl(&cfg),
                Project::decl(&cfg),
                RecentProject::decl(&cfg),
                Entry::decl(&cfg),
                EntryKind::decl(&cfg),
                FileText::decl(&cfg),
                FilesChanged::decl(&cfg),
                SearchQuery::decl(&cfg),
                SearchResults::decl(&cfg),
                SearchEnd::decl(&cfg),
                FileMatches::decl(&cfg),
                LineMatch::decl(&cfg),
                Account::decl(&cfg),
                AccountNews::decl(&cfg),
                CatalogAsk::decl(&cfg),
                CatalogKind::decl(&cfg),
                CatalogUse::decl(&cfg),
                RunState::decl(&cfg),
                RunLog::decl(&cfg),
                GitState::decl(&cfg),
                GitChanges::decl(&cfg),
                GitChange::decl(&cfg),
                GitChangeKind::decl(&cfg),
                GitAuthor::decl(&cfg),
                Tick::decl(&cfg),
            ],
        ),
        #[cfg(feature = "lab")]
        file(
            "lab",
            &[
                crate::lab::LabRequest::decl(&cfg),
                crate::lab::LabCommands::decl(&cfg),
                crate::lab::LabStream::decl(&cfg),
                crate::lab::LabStreams::decl(&cfg),
                crate::lab::PreviewStarted::decl(&cfg),
            ],
        ),
    ]
}

fn file(folder: &str, declarations: &[String]) -> (PathBuf, String) {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src");
    let mut out =
        String::from("// Generated from crates/protocol by `npm run bindings`. Do not edit.\n");
    for declaration in declarations {
        out.push_str("\nexport ");
        out.push_str(declaration);
        out.push('\n');
    }
    (src.join(folder).join("bindings.ts"), out)
}
