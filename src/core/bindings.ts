// Generated from crates/protocol by `npm run bindings`. Do not edit.

export type Request = { "cmd": "app_info" } | { "cmd": "open_project", path: string, } | { "cmd": "close_project", project: number, } | { "cmd": "recent_projects" } | { "cmd": "load_state", project: number, key: string, } | { "cmd": "save_state", project: number, key: string, value: unknown, } | { "cmd": "load_setting", key: string, } | { "cmd": "save_setting", key: string, value: unknown, } | { "cmd": "account" } | { "cmd": "begin_sign_in" } | { "cmd": "finish_sign_in", answer: string, } | { "cmd": "sign_out" } | { "cmd": "credits" } | { "cmd": "blueprint", description: string, } | { "cmd": "catalog", ask: CatalogAsk, } | { "cmd": "list_folder", project: number, path: string, } | { "cmd": "read_file", project: number, path: string, } | { "cmd": "write_file", project: number, path: string, text: string, stamp: string, } | { "cmd": "create_entry", project: number, path: string, kind: EntryKind, } | { "cmd": "rename_entry", project: number, from: string, to: string, } | { "cmd": "delete_entry", project: number, path: string, } | { "cmd": "find_files", project: number, query: string, } | { "cmd": "named_files", project: number, paths: Array<string>, } | { "cmd": "git_start", project: number, } | { "cmd": "git_stage", project: number, paths: Array<string> | null, } | { "cmd": "git_unstage", project: number, paths: Array<string> | null, } | { "cmd": "git_discard", project: number, path: string, } | { "cmd": "git_commit", project: number, message: string, } | { "cmd": "save_git_author", author: GitAuthor, } | { "cmd": "git_last", project: number, path: string, } | { "cmd": "run_project", project: number, } | { "cmd": "restart_project", project: number, } | { "cmd": "stop_project", project: number, } | { "cmd": "resize_terminal", id: number, cols: number, rows: number, } | { "cmd": "ack_terminal", id: number, bytes: number, } | { "cmd": "write", id: number, data: Array<string>, };

export type Commands = { app_info: AppInfo, open_project: Project, close_project: null, recent_projects: Array<RecentProject>, load_state: unknown, save_state: null, load_setting: unknown, save_setting: null, account: Account, begin_sign_in: string, finish_sign_in: Account, sign_out: null, credits: number, blueprint: unknown, catalog: unknown, list_folder: Array<Entry>, read_file: FileText, write_file: string, create_entry: null, rename_entry: null, delete_entry: null, find_files: Array<string>, named_files: Array<string | null>, git_start: null, git_stage: null, git_unstage: null, git_discard: null, git_commit: null, save_git_author: null, git_last: string, run_project: null, restart_project: null, stop_project: null, resize_terminal: null, ack_terminal: null, write: null, };

export type Stream = { "stream": "tick" } | { "stream": "files", project: number, } | { "stream": "git", project: number, } | { "stream": "terminal", project: number, cols: number, rows: number, } | { "stream": "account" } | { "stream": "run", project: number, } | { "stream": "run_log", project: number, } | { "stream": "search", project: number, query: SearchQuery, };

export type Streams = { tick: Tick, files: FilesChanged, git: GitState, terminal: ArrayBuffer, account: AccountNews, run: RunState, run_log: RunLog, search: SearchResults, };

export const PROTOCOL_VERSION = 1;

export type AppInfo = { version: string, protocol: number, os: string, arch: string, data_dir: string, };

export type ErrorInfo = { code: ErrorCode, 
/**
 * For a person to read. Programs decide by the code.
 */
message: string, };

export type ErrorCode = "bad_request" | "stream_gone" | "project_gone" | "not_found" | "already_exists" | "outside_project" | "conflict" | "not_text" | "too_large" | "bad_pattern" | "cannot_run" | "signed_out" | "cloud" | "no_author" | "git" | "internal";

export type Project = { id: number, name: string, 
/**
 * The folder, as the system writes it.
 */
root: string, };

export type RecentProject = { name: string, root: string, 
/**
 * The folder is not there now. It may be on a disk that is not connected.
 */
missing: boolean, };

export type Entry = { name: string, kind: EntryKind, 
/**
 * Git ignores it.
 */
ignored: boolean, };

export type EntryKind = "folder" | "file";

export type FileText = { text: string, 
/**
 * Identifies this text. A write names the stamp it started from.
 */
stamp: string, };

export type FilesChanged = { 
/**
 * Created, changed, renamed (both names) or gone.
 */
paths: Array<string>, 
/**
 * Too much changed to name it; look again at everything.
 */
everything: boolean, 
/**
 * Why some changes may go unnoticed.
 */
problem: string | null, };

export type SearchQuery = { text: string, 
/**
 * `text` is a regular expression.
 */
regex: boolean, match_case: boolean, whole_word: boolean, 
/**
 * Patterns as in a `.gitignore`, separated by commas. Empty means every file.
 */
include: string, exclude: string, };

export type SearchResults = { files: Array<FileMatches>, end: SearchEnd | null, };

export type SearchEnd = "complete" | "capped";

export type FileMatches = { path: string, lines: Array<LineMatch>, };

export type LineMatch = { 
/**
 * Of the first match, both from 1.
 */
line: number, column: number, 
/**
 * The line without its indent, or a part of it if it is long.
 */
text: string, 
/**
 * Start and end of each match in `text`.
 */
marks: Array<[number, number]>, };

export type Account = { "state": "signed_out" } | { "state": "signed_in", email: string, };

export type AccountNews = { account: Account, 
/**
 * Why signing in from the browser did not work, if that is the news.
 */
problem: string | null, };

export type CatalogAsk = { "what": "templates", filters: { [key in string]: string }, } | { "what": "assets", filters: { [key in string]: string }, } | { "what": "asset", id: string, } | { "what": "facets" } | { "what": "favorites" } | { "what": "save", kind: CatalogKind, id: string, } | { "what": "unsave", kind: CatalogKind, id: string, } | { "what": "recent" } | { "what": "track", kind: CatalogKind, id: string, action: CatalogUse, };

export type CatalogKind = "template" | "asset";

export type CatalogUse = "view" | "use" | "copy";

export type RunState = { "state": "idle" } | { "state": "starting" } | { "state": "running", address: string, } | { "state": "stopped" } | { "state": "failed", message: string, };

export type RunLog = { 
/**
 * The lines are of a new start. What came before does not belong to them.
 */
restarted: boolean, lines: Array<string>, };

export type GitState = { "state": "none" } | { "state": "within", folder: string, } | { "state": "failed", message: string, } | { "state": "ready", 
/**
 * None if a commit is checked out instead of a branch.
 */
branch: string | null, 
/**
 * The last commit. None before the first one.
 */
head: string | null, staged: GitChanges, 
/**
 * What is on disk and not staged. A file can be in both.
 */
changed: GitChanges, };

export type GitChanges = { files: Array<GitChange>, count: number, };

export type GitChange = { path: string, kind: GitChangeKind, };

export type GitChangeKind = "added" | "changed" | "deleted" | "conflict";

export type GitAuthor = { name: string, email: string, };

export type Tick = { count: number, };
