//! Full-text search. It reads the files on a few threads of its own and stops when the
//! [`Search`] is dropped.

use std::collections::BTreeMap;
use std::fs::File;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::thread;
use std::time::{Duration, Instant};

use aakaar_protocol::{FileMatches, LineMatch, SearchEnd, SearchQuery, SearchResults};
use grep_matcher::Matcher;
use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use grep_searcher::{BinaryDetection, Searcher, SearcherBuilder, Sink, SinkMatch};
use ignore::gitignore::{Gitignore, GitignoreBuilder};

use crate::Error;
use crate::files::MAX_TEXT;

/// A search ends after this many lines.
const MAX_LINES: usize = 5000;
/// How long to collect results, after the first ones.
const COLLECT: Duration = Duration::from_millis(50);
/// Files that a thread takes at a time.
const BLOCK: usize = 32;
/// The longest part of a line that is shown, and what is left before the match, in bytes.
const SHOWN: usize = 240;
const BEFORE: usize = 40;

/// Dropping it ends the search.
pub struct Search {
    progress: Arc<Progress>,
}

#[derive(Default)]
struct Progress {
    stop: AtomicBool,
    /// Files opened so far.
    opened: AtomicUsize,
}

impl Progress {
    fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }
}

impl Drop for Search {
    fn drop(&mut self) {
        self.progress.stop.store(true, Ordering::Relaxed);
    }
}

/// Searches `files`, which are in order, and reports what it finds in the same order.
pub fn start(
    root: &Path,
    files: Arc<Vec<String>>,
    query: &SearchQuery,
    send: impl Fn(SearchResults) + Send + 'static,
) -> Result<Search, Error> {
    let work = Work {
        root: root.to_path_buf(),
        files,
        matcher: matcher(query)?,
        include: patterns(&query.include)?,
        exclude: patterns(&query.exclude)?,
        next: AtomicUsize::new(0),
        progress: Arc::default(),
    };
    let progress = work.progress.clone();
    // Half of the processor stays free for the person who types meanwhile.
    let threads = thread::available_parallelism().map_or(1, |count| count.get().div_ceil(2));
    thread::Builder::new()
        .name("search".into())
        .spawn(move || work.run(threads.min(6), &send))?;
    Ok(Search { progress })
}

fn matcher(query: &SearchQuery) -> Result<RegexMatcher, Error> {
    RegexMatcherBuilder::new()
        .fixed_strings(!query.regex)
        .case_insensitive(!query.match_case)
        .word(query.whole_word)
        .line_terminator(Some(b'\n'))
        .build(&query.text)
        .map_err(|error| Error::BadPattern(error.to_string()))
}

fn patterns(list: &str) -> Result<Option<Gitignore>, Error> {
    let bad = |error: ignore::Error| Error::BadPattern(error.to_string());
    let mut patterns = GitignoreBuilder::new("");
    for pattern in list.split(',').map(str::trim) {
        patterns.add_line(None, pattern).map_err(bad)?;
    }
    let patterns = patterns.build().map_err(bad)?;
    Ok(Some(patterns).filter(|patterns| !patterns.is_empty()))
}

struct Work {
    root: PathBuf,
    files: Arc<Vec<String>>,
    matcher: RegexMatcher,
    include: Option<Gitignore>,
    exclude: Option<Gitignore>,
    /// The next block of files that nobody has taken.
    next: AtomicUsize,
    progress: Arc<Progress>,
}

impl Work {
    fn run(&self, threads: usize, send: &dyn Fn(SearchResults)) {
        let (found, results) = channel();
        thread::scope(|scope| {
            for _ in 0..threads {
                let found = found.clone();
                scope.spawn(move || {
                    let mut searcher = SearcherBuilder::new()
                        .binary_detection(BinaryDetection::quit(0))
                        .build();
                    loop {
                        let block = self.next.fetch_add(1, Ordering::Relaxed);
                        let Some(files) = self.files.chunks(BLOCK).nth(block) else {
                            return;
                        };
                        let files = files
                            .iter()
                            .filter_map(|path| self.file(&mut searcher, path));
                        let files = files.collect();
                        if self.progress.stopped() || found.send((block, files)).is_err() {
                            return;
                        }
                    }
                });
            }
            drop(found);
            self.report(&results, send);
        });
    }

    /// The matches in one file. None if there are none, or if it cannot be read.
    fn file(&self, searcher: &mut Searcher, path: &str) -> Option<FileMatches> {
        let fits = |patterns: &Gitignore| {
            let found = patterns.matched_path_or_any_parents(path, false);
            found.is_ignore()
        };
        if self.progress.stopped()
            || self.include.as_ref().is_some_and(|include| !fits(include))
            || self.exclude.as_ref().is_some_and(fits)
        {
            return None;
        }
        self.progress.opened.fetch_add(1, Ordering::Relaxed);
        let file = File::open(self.root.join(path)).ok()?;
        if file.metadata().ok()?.len() > MAX_TEXT {
            return None;
        }
        let mut lines = Lines {
            matcher: &self.matcher,
            progress: &self.progress,
            found: Vec::new(),
        };
        searcher
            .search_file(&self.matcher, &file, &mut lines)
            .ok()?;
        (!lines.found.is_empty()).then(|| FileMatches {
            path: path.to_owned(),
            lines: lines.found,
        })
    }

    /// Puts the results in order and sends them on, a few times a second.
    fn report(&self, results: &Receiver<(usize, Vec<FileMatches>)>, send: &dyn Fn(SearchResults)) {
        let mut early = BTreeMap::new();
        let mut next = 0;
        let mut left = MAX_LINES;
        let mut end = SearchEnd::Complete;
        let mut files = Vec::new();
        let mut due = Instant::now(); // The first results do not wait.
        loop {
            let wait = match files.is_empty() {
                true => COLLECT,
                false => due.saturating_duration_since(Instant::now()),
            };
            match results.recv_timeout(wait) {
                Ok((block, found)) => drop(early.insert(block, found)),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break,
            }
            while let Some(found) = early.remove(&next) {
                next += 1;
                for mut file in found {
                    if file.lines.len() > left {
                        file.lines.truncate(left);
                        end = SearchEnd::Capped;
                    }
                    left -= file.lines.len();
                    if !file.lines.is_empty() {
                        files.push(file);
                    }
                }
            }
            if end == SearchEnd::Capped || self.progress.stopped() {
                break;
            }
            if !files.is_empty() && Instant::now() >= due {
                let files = std::mem::take(&mut files);
                send(SearchResults { files, end: None });
                due = Instant::now() + COLLECT;
            }
        }
        if self.progress.stop.swap(true, Ordering::Relaxed) {
            return; // Nobody waits for it any more.
        }
        send(SearchResults {
            files,
            end: Some(end),
        });
    }
}

struct Lines<'a> {
    matcher: &'a RegexMatcher,
    progress: &'a Progress,
    found: Vec<LineMatch>,
}

impl Sink for Lines<'_> {
    type Error = io::Error;

    fn matched(&mut self, _: &Searcher, line: &SinkMatch<'_>) -> Result<bool, io::Error> {
        let number = line.line_number().unwrap_or(1);
        self.found.extend(shown(self.matcher, number, line.bytes()));
        // One more than is shown, to know that there are more.
        Ok(self.found.len() <= MAX_LINES && !self.progress.stopped())
    }
}

/// What to show of a line that matches.
fn shown(matcher: &RegexMatcher, number: u64, line: &[u8]) -> Option<LineMatch> {
    let line = line.strip_suffix(b"\n").unwrap_or(line);
    let line = line.strip_suffix(b"\r").unwrap_or(line);
    let first = matcher.find(line).ok()??;
    let indent = line.len() - line.trim_ascii_start().len();
    // A character of several bytes is not cut.
    let whole = |mut at: usize| {
        while at < line.len() && line[at] & 0b1100_0000 == 0b1000_0000 {
            at += 1;
        }
        at.min(line.len())
    };
    let start = match first.start().checked_sub(BEFORE) {
        Some(start) if first.start() > indent + SHOWN / 2 => whole(start),
        _ => indent.min(first.start()),
    };
    let end = whole(start + SHOWN);
    let units = |from: usize, to: usize| {
        let text = String::from_utf8_lossy(&line[from..to.max(from)]);
        text.encode_utf16().count() as u32
    };
    let mut marks = Vec::new();
    let _ = matcher.find_iter(line, |found| {
        if found.start() >= end {
            return false;
        }
        marks.push((
            units(start, found.start()),
            units(start, found.end().min(end)),
        ));
        true
    });
    Some(LineMatch {
        line: number as u32,
        column: units(0, first.start()) + 1,
        text: String::from_utf8_lossy(&line[start..end]).into_owned(),
        marks,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// Runs a search to its end.
    fn run(root: &Path, files: &[&str], query: &SearchQuery) -> (Vec<FileMatches>, SearchEnd) {
        let files = Arc::new(files.iter().map(ToString::to_string).collect());
        let (tx, rx) = channel();
        let _search = start(root, files, query, move |some| drop(tx.send(some))).unwrap();
        let mut all = Vec::new();
        loop {
            let some = rx.recv_timeout(Duration::from_secs(10)).unwrap();
            all.extend(some.files);
            if let Some(end) = some.end {
                return (all, end);
            }
        }
    }

    fn query(text: &str) -> SearchQuery {
        SearchQuery {
            text: text.into(),
            ..SearchQuery::default()
        }
    }

    #[test]
    fn finds_lines_and_marks_them() {
        let dir = tempfile::tempdir().unwrap();
        let long = format!("{}Cart{}", "é".repeat(400), "x".repeat(900));
        let text = format!("one\r\n\t  const cart = \"💡\"; // cart\r\n{long}\n");
        fs::write(dir.path().join("a.ts"), text).unwrap();
        fs::write(dir.path().join("b.bin"), b"cart\0cart").unwrap();
        fs::write(dir.path().join("c.ts"), "a cartoon.\n").unwrap();
        let files = ["a.ts", "b.bin", "c.ts", "gone.ts"];

        let (found, end) = run(dir.path(), &files, &query("cart"));
        assert_eq!(end, SearchEnd::Complete);
        let places = found.iter().map(|file| (&*file.path, file.lines.len()));
        assert_eq!(places.collect::<Vec<_>>(), [("a.ts", 2), ("c.ts", 1)]);
        let expected = LineMatch {
            line: 2,
            column: 10,
            text: "const cart = \"💡\"; // cart".into(),
            marks: vec![(6, 10), (22, 26)],
        };
        assert_eq!(found[0].lines[0], expected);
        let long = &found[0].lines[1];
        assert_eq!((long.line, long.column), (3, 401));
        assert_eq!(long.marks, [(20, 24)]);
        assert!(long.text.starts_with("éé") && long.text.contains("éCartx"));
        assert!(long.text.len() <= SHOWN, "{}", long.text.len());
    }

    #[test]
    fn follows_the_options() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src/ui")).unwrap();
        let files = ["docs.md", "src/a.ts", "src/ui/b.css", "src/ui/b.ts"];
        for file in files {
            fs::write(dir.path().join(file), "Cart(1)\ncartoon\n").unwrap();
        }
        let count = |query: SearchQuery| {
            let (found, _) = run(dir.path(), &files, &query);
            let lines = found.iter().map(|file| file.lines.len()).sum::<usize>();
            (found.len(), lines)
        };
        assert_eq!(count(query("cart")), (4, 8));
        assert_eq!(count(query("t(1)")), (4, 4), "not a pattern");
        for (change, expected) in [
            (
                SearchQuery {
                    match_case: true,
                    ..query("cart")
                },
                (4, 4),
            ),
            (
                SearchQuery {
                    whole_word: true,
                    ..query("cart")
                },
                (4, 4),
            ),
            (
                SearchQuery {
                    regex: true,
                    ..query(r"^cart\(\d\)$")
                },
                (4, 4),
            ),
            (
                SearchQuery {
                    include: "*.ts, docs.md".into(),
                    ..query("cart")
                },
                (3, 6),
            ),
            (
                SearchQuery {
                    include: "src".into(),
                    exclude: "ui/, *.md".into(),
                    ..query("cart")
                },
                (1, 2),
            ),
        ] {
            assert_eq!(count(change.clone()), expected, "{change:?}");
        }
        let wrong = SearchQuery {
            regex: true,
            ..query("(")
        };
        let wrong = start(dir.path(), Arc::default(), &wrong, |_| {});
        assert!(matches!(wrong.err(), Some(Error::BadPattern(_))));
    }

    #[test]
    fn says_so_when_there_are_too_many() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a"), "x\n".repeat(MAX_LINES)).unwrap();
        fs::write(dir.path().join("b"), "x\n").unwrap();
        let lines = |found: &[FileMatches]| found.iter().map(|file| file.lines.len()).sum();
        let (found, end) = run(dir.path(), &["a"], &query("x"));
        assert_eq!((lines(&found), end), (MAX_LINES, SearchEnd::Complete));
        let (found, end) = run(dir.path(), &["a", "b"], &query("x"));
        assert_eq!((lines(&found), end), (MAX_LINES, SearchEnd::Capped));
    }

    #[test]
    fn a_cancelled_search_stops_reading_files() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.ts"), "nothing\n").unwrap();
        fs::write(dir.path().join("b.ts"), "needle\n").unwrap();
        // Reading a million takes seconds, so there is a lot left to stop.
        let mut files = vec!["a.ts".to_string(); 1_000_000];
        files[0] = "b.ts".into();
        let total = files.len();
        let (tx, rx) = channel();
        let send = move |some| drop(tx.send(some));
        let search = start(dir.path(), Arc::new(files), &query("needle"), send).unwrap();
        let progress = search.progress.clone();
        let first = rx.recv_timeout(Duration::from_secs(10)).unwrap();
        assert_eq!(first.files.len(), 1);

        drop(search);
        // The sender is gone when all threads have ended.
        let after = rx.recv_timeout(Duration::from_secs(10));
        assert!(
            matches!(after, Err(RecvTimeoutError::Disconnected)),
            "{after:?}"
        );
        let opened = progress.opened.load(Ordering::Relaxed);
        assert!(opened > 0 && opened < total, "{opened} of {total}");
    }
}
