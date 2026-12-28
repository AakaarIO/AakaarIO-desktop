//! Which files Git ignores. One set of rules for the file tree, the watcher and the search.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use ignore::Match;
use ignore::gitignore::{Gitignore, GitignoreBuilder};

use crate::lock;

pub struct Ignored {
    root: PathBuf,
    /// Rules from around the project, strongest first: the repository it is a part of, its
    /// `info/exclude`, and the person's own.
    outside: Vec<Gitignore>,
    /// The `.gitignore` of each folder in the project, read when it is first needed.
    folders: Mutex<HashMap<PathBuf, Option<Arc<Gitignore>>>>,
}

impl Ignored {
    pub fn new(root: &Path) -> Self {
        let mut outside = Vec::new();
        // Only as far up as the repository goes: a `.gitignore` above it means nothing here.
        if let Some(repository) = root.ancestors().find(|folder| is_repository(folder)) {
            let above = root.ancestors().skip(1);
            let above = above.take_while(|folder| folder.starts_with(repository));
            outside.extend(above.filter_map(|folder| rules(folder, &folder.join(".gitignore"))));
            outside.extend(rules(repository, &repository.join(".git/info/exclude")));
        }
        outside.push(GitignoreBuilder::new(root).build_global().0);
        Self {
            root: root.to_path_buf(),
            outside,
            folders: Mutex::default(),
        }
    }

    /// Whether Git ignores a path in the project, by itself or because of a folder it is in.
    pub fn covers(&self, path: &Path, is_folder: bool) -> bool {
        let mut above: Vec<&Path> = path
            .ancestors()
            .skip(1)
            .take_while(|folder| folder.starts_with(&self.root) && *folder != self.root)
            .collect();
        above.reverse();
        above.into_iter().any(|folder| self.names(folder, true)) || self.names(path, is_folder)
    }

    /// The same for a path in a folder that is known not to be ignored.
    pub fn names(&self, path: &Path, is_folder: bool) -> bool {
        if path == self.root {
            return false;
        }
        for folder in path.ancestors().skip(1) {
            if let Some(rules) = self.folder(folder) {
                match rules.matched(path, is_folder) {
                    Match::Ignore(_) => return true,
                    Match::Whitelist(_) => return false,
                    Match::None => {}
                }
            }
            if folder == self.root {
                break;
            }
        }
        let matches = self.outside.iter();
        let mut matches = matches.map(|rules| rules.matched(path, is_folder));
        matches
            .find(|found| !found.is_none())
            .is_some_and(|found| found.is_ignore())
    }

    /// Call after a `.gitignore` in the project has changed.
    pub fn forget(&self) {
        lock(&self.folders).clear();
    }

    fn folder(&self, folder: &Path) -> Option<Arc<Gitignore>> {
        if let Some(known) = lock(&self.folders).get(folder) {
            return known.clone();
        }
        let found = rules(folder, &folder.join(".gitignore")).map(Arc::new);
        lock(&self.folders).insert(folder.to_path_buf(), found.clone());
        found
    }
}

/// An empty `.git` folder is not one. In a worktree or a submodule `.git` is a file.
fn is_repository(folder: &Path) -> bool {
    let git = folder.join(".git");
    git.is_file() || git.join("HEAD").is_file()
}

/// The rules in `file`, which count from `folder`. None when there are no rules in it.
fn rules(folder: &Path, file: &Path) -> Option<Gitignore> {
    let mut builder = GitignoreBuilder::new(folder);
    let _ = builder.add(file); // A missing file and a line that is no pattern both mean "none".
    builder.build().ok().filter(|rules| !rules.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn follows_the_rules_of_git() {
        let dir = tempfile::tempdir().unwrap();
        let repository = dir.path().canonicalize().unwrap();
        let root = repository.join("app");
        fs::create_dir_all(root.join("src/deep")).unwrap();
        fs::create_dir_all(repository.join(".git/info")).unwrap();
        fs::write(repository.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::write(repository.join(".gitignore"), "*.log\n").unwrap();
        fs::write(repository.join(".git/info/exclude"), "secret.txt\n").unwrap();
        fs::write(
            root.join(".gitignore"),
            "/build\n!keep.log\nnode_modules/\n",
        )
        .unwrap();
        fs::write(root.join("src/.gitignore"), "*.tmp\n").unwrap();

        let ignored = Ignored::new(&root);
        for (path, is_folder, expected) in [
            ("src", true, false),
            ("a.log", false, true),
            ("keep.log", false, false),
            ("secret.txt", false, true),
            ("build", true, true),
            ("build/deep/file.js", false, true),
            ("src/build", true, false),
            ("node_modules/react/index.js", false, true),
            ("src/deep/x.tmp", false, true),
            ("x.tmp", false, false),
        ] {
            assert_eq!(
                ignored.covers(&root.join(path), is_folder),
                expected,
                "{path}"
            );
        }
        fs::write(root.join(".gitignore"), "").unwrap();
        assert!(ignored.covers(&root.join("build"), true));
        ignored.forget();
        assert!(!ignored.covers(&root.join("build"), true));
    }

    #[test]
    fn a_gitignore_above_a_project_without_a_repository_means_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap().join("project");
        fs::create_dir(&root).unwrap();
        fs::create_dir(dir.path().join(".git")).unwrap(); // Empty, so not a repository.
        fs::write(dir.path().join(".gitignore"), "*\n").unwrap();
        assert!(!Ignored::new(&root).covers(&root.join("index.html"), false));
    }
}
