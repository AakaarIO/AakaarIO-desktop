//! The names of a project's files, and finding one by typing a part of it.

use std::cmp::Reverse;
use std::sync::{Arc, Mutex};
use std::thread;

use nucleo_matcher::pattern::{AtomKind, CaseMatching, Normalization, Pattern};
use nucleo_matcher::{Config, Matcher, Utf32Str};

use crate::lock;

/// How many files an answer has at most.
const SHOWN: usize = 100;

/// Every file that Git does not ignore, in order. The watcher keeps it up to date.
#[derive(Default)]
pub struct FileList(Mutex<Arc<Vec<String>>>);

impl FileList {
    pub fn now(&self) -> Arc<Vec<String>> {
        lock(&self.0).clone()
    }

    pub fn replace(&self, mut files: Vec<String>) {
        files.sort_unstable();
        *lock(&self.0) = Arc::new(files);
    }

    /// `gone` are files, or folders with all that was in them.
    pub fn update(&self, new: Vec<String>, gone: &[String]) {
        let mut files = lock(&self.0);
        for path in gone {
            let inside = format!("{path}/");
            let first = files.partition_point(|file| *file < inside);
            let count = files[first..].partition_point(|file| file.starts_with(&inside));
            if count > 0 {
                Arc::make_mut(&mut files).drain(first..first + count);
            }
            if let Ok(at) = files.binary_search(path) {
                Arc::make_mut(&mut files).remove(at);
            }
        }
        for path in new {
            if let Err(at) = files.binary_search(&path) {
                Arc::make_mut(&mut files).insert(at, path);
            }
        }
    }
}

/// The files that fit best: every part of the query between spaces is in the path, its letters in
/// this order but not always next to each other.
pub fn find<'a>(files: &'a [String], query: &str) -> Vec<&'a str> {
    let kind = AtomKind::Fuzzy;
    let pattern = Pattern::new(query, CaseMatching::Ignore, Normalization::Smart, kind);
    let threads = thread::available_parallelism().map_or(1, |count| count.get().min(4));
    let part = files.len().div_ceil(threads).max(1);
    let mut found: Vec<_> = thread::scope(|scope| {
        let parts = files.chunks(part);
        let parts: Vec<_> = parts
            .map(|files| scope.spawn(|| best(files, &pattern)))
            .collect();
        let parts = parts
            .into_iter()
            .map(|part| part.join().unwrap_or_default());
        parts.flatten().collect()
    });
    found.sort_unstable();
    found.truncate(SHOWN);
    found.into_iter().map(|(_, _, path)| path).collect()
}

type Rank<'a> = (Reverse<u32>, usize, &'a str);

/// The best of these: by score, then the shortest, then by name.
fn best<'a>(files: &'a [String], pattern: &Pattern) -> Vec<Rank<'a>> {
    let mut matcher = Matcher::new(Config::DEFAULT.match_paths());
    let mut letters = Vec::new();
    let ranked = files.iter().filter_map(|path| {
        let score = pattern.score(Utf32Str::new(path, &mut letters), &mut matcher)?;
        Some((Reverse(score), path.len(), path.as_str()))
    });
    let mut ranked: Vec<_> = ranked.collect();
    if ranked.len() > SHOWN {
        ranked.select_nth_unstable(SHOWN);
        ranked.truncate(SHOWN);
    }
    ranked
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(files: &[&str]) -> FileList {
        let list = FileList::default();
        list.replace(files.iter().map(ToString::to_string).collect());
        list
    }

    #[test]
    fn finds_the_likely_file_first() {
        let files = list(&[
            "src/ui/button.tsx",
            "src/ui/buttons/index.ts",
            "src/table/but/on.ts",
            "docs/Button.md",
            "package.json",
        ]);
        let files = files.now();
        assert_eq!(find(&files, "button.tsx"), ["src/ui/button.tsx"]);
        assert_eq!(find(&files, "ui BUTTON")[0], "src/ui/button.tsx");
        assert_eq!(find(&files, "pkgjson"), ["package.json"]);
        assert_eq!(find(&files, "nothing like it"), [""; 0]);
        assert_eq!(find(&files, "").len(), 5);
        assert_eq!(find(&[], "a"), [""; 0]);
    }

    #[test]
    fn follows_changes() {
        let files = list(&["a.ts", "a/b.ts", "a/c/d.ts", "ab.ts", "z.ts"]);
        let before = files.now();
        let new = ["a/new.ts", "z.ts"].map(String::from).to_vec();
        files.update(new, &["a/c".into(), "ab.ts".into(), "unknown".into()]);
        assert_eq!(*files.now(), ["a.ts", "a/b.ts", "a/new.ts", "z.ts"]);
        files.update(Vec::new(), &["a".into()]);
        assert_eq!(*files.now(), ["a.ts", "z.ts"]);
        assert_eq!(before.len(), 5, "a search under way keeps its list");
    }
}
