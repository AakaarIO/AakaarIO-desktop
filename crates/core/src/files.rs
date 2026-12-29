//! The files of one open project. Every path from outside comes through here, is made
//! canonical and must lie in the project's folder.

use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};

use aakaar_protocol::{Entry, EntryKind, FileText};

use crate::ignored::Ignored;
use crate::watch::{Watcher, name};
use crate::{Error, git, lock};

/// Files over this size are not opened as text.
pub const MAX_TEXT: u64 = 20 * 1024 * 1024;
/// Names of the files that `write` makes for a moment. The watcher leaves them out.
pub const TEMPORARY: &str = ".aakaar-";

pub struct Project {
    pub root: PathBuf,
    pub ignored: Arc<Ignored>,
    pub watcher: Watcher,
    pub git: git::Shared,
    /// Held from comparing a file's stamp until it is replaced.
    writing: Mutex<()>,
}

impl Project {
    /// `root` must be canonical.
    pub fn open(root: PathBuf) -> io::Result<Self> {
        let ignored = Arc::new(Ignored::new(&root));
        Ok(Self {
            watcher: Watcher::start(root.clone(), ignored.clone())?,
            root,
            ignored,
            git: git::Shared::default(),
            writing: Mutex::default(),
        })
    }

    /// One level of the tree: folders first, then by name.
    pub fn list(&self, path: &str) -> Result<Vec<Entry>, Error> {
        let folder = self.existing(path)?;
        let all_ignored = folder != self.root && self.ignored.covers(&folder, true);
        let mut entries = Vec::new();
        for entry in fs::read_dir(&folder).map_err(|error| failed(path, error))? {
            let entry = entry?;
            if entry.file_name() == ".git" {
                continue;
            }
            let mut kind = entry.file_type()?;
            if kind.is_symlink()
                && let Ok(target) = fs::metadata(entry.path())
            {
                kind = target.file_type();
            }
            entries.push(Entry {
                name: entry.file_name().to_string_lossy().into_owned(),
                ignored: all_ignored || self.ignored.names(&entry.path(), kind.is_dir()),
                kind: if kind.is_dir() {
                    EntryKind::Folder
                } else {
                    EntryKind::File
                },
            });
        }
        entries.sort_by_cached_key(|entry| {
            (
                entry.kind == EntryKind::File,
                entry.name.to_lowercase(),
                entry.name.clone(),
            )
        });
        Ok(entries)
    }

    pub fn read(&self, path: &str) -> Result<FileText, Error> {
        let bytes = self.bytes(path, &self.existing(path)?)?;
        let stamp = stamp(&bytes);
        let text = text(path, bytes)?;
        Ok(FileText { text, stamp })
    }

    /// Replaces a file's text in one step and returns the new stamp. `base` is the stamp of the
    /// text the change was made to.
    pub fn write(&self, path: &str, text: &str, base: &str) -> Result<String, Error> {
        // A link stays a link: the file it leads to is the one replaced.
        let file = self.existing(path)?;
        if text.len() as u64 > MAX_TEXT {
            return Err(Error::TooLarge(path.into()));
        }
        let _writing = lock(&self.writing);
        if stamp(&self.bytes(path, &file)?) != base {
            return Err(Error::Conflict(path.into()));
        }
        let permissions = fs::metadata(&file)?.permissions();
        if permissions.readonly() {
            // Replacing it would work, but is not what "read only" means.
            return Err(failed(path, io::ErrorKind::PermissionDenied.into()));
        }
        let folder = file.parent().unwrap_or(&self.root);
        let mut new = tempfile::Builder::new()
            .prefix(TEMPORARY)
            .tempfile_in(folder)
            .map_err(|error| failed(path, error))?;
        new.write_all(text.as_bytes())?;
        new.as_file().set_permissions(permissions)?;
        new.as_file().sync_data()?;
        new.persist(&file).map_err(|error| error.error)?;
        Ok(stamp(text.as_bytes()))
    }

    pub fn create(&self, path: &str, kind: EntryKind) -> Result<(), Error> {
        let new = self.place(path)?;
        match kind {
            EntryKind::Folder => fs::create_dir(&new),
            EntryKind::File => fs::File::create_new(&new).map(drop),
        }
        .map_err(|error| failed(path, error))
    }

    pub fn rename(&self, from: &str, to: &str) -> Result<(), Error> {
        let (old, new) = (self.place(from)?, self.place(to)?);
        let old_file = fs::symlink_metadata(&old).map_err(|error| failed(from, error))?;
        // The system would replace a file at the new name without asking. On a disk that does
        // not tell "a" from "A", changing only the case finds the file itself; that is fine.
        let case_only = || old.canonicalize().ok() == new.canonicalize().ok();
        if fs::symlink_metadata(&new).is_ok() && (old_file.is_symlink() || !case_only()) {
            return Err(Error::AlreadyExists(to.into()));
        }
        fs::rename(&old, &new).map_err(|error| failed(from, error))
    }

    /// Moves a file or a folder to the system's trash.
    pub fn delete(&self, path: &str) -> Result<(), Error> {
        let old = self.place(path)?;
        fs::symlink_metadata(&old).map_err(|error| failed(path, error))?;
        trash::delete(old).map_err(|error| io::Error::other(error.to_string()).into())
    }

    fn bytes(&self, path: &str, file: &Path) -> Result<Vec<u8>, Error> {
        let about = fs::metadata(file).map_err(|error| failed(path, error))?;
        if !about.is_file() {
            // Reading a pipe or a device could wait forever.
            return Err(Error::NotText(path.into()));
        }
        let mut bytes = Vec::with_capacity(about.len().min(MAX_TEXT) as usize + 1);
        let file = fs::File::open(file).map_err(|error| failed(path, error))?;
        file.take(MAX_TEXT + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_TEXT {
            return Err(Error::TooLarge(path.into()));
        }
        Ok(bytes)
    }

    /// The file that a path in the output of a program names.
    pub fn named(&self, path: &str) -> Option<String> {
        let path = without_url_slashes(path);
        let path = path.strip_prefix(plain(&self.root)).unwrap_or(path);
        let path = name(path.strip_prefix(".").unwrap_or(path));
        self.existing(&path).ok()?.is_file().then_some(path)
    }

    /// Something that exists in the project, with every link on the way followed.
    pub fn existing(&self, path: &str) -> Result<PathBuf, Error> {
        let full = self.root.join(relative(path)?);
        let full = full.canonicalize().map_err(|error| failed(path, error))?;
        self.inside(path, full)
    }

    /// A name in a folder of the project, whether or not anything is there. The name itself
    /// is not followed if it is a link: renaming or deleting is about the link.
    fn place(&self, path: &str) -> Result<PathBuf, Error> {
        let full = self.root.join(relative(path)?);
        let (Some(folder), Some(name)) = (full.parent(), Path::new(path).file_name()) else {
            return Err(Error::OutsideProject(path.into()));
        };
        let folder = folder.canonicalize().map_err(|error| failed(path, error))?;
        Ok(self.inside(path, folder)?.join(name))
    }

    /// The place of a file that Git may know, whether or not it is there. Git does not follow
    /// links, so none may be on the way.
    pub fn unlinked(&self, path: &str) -> Result<PathBuf, Error> {
        let inside = relative(path)?;
        let mut folders = inside.ancestors().skip(1);
        let linked = folders.any(|folder| self.root.join(folder).is_symlink());
        if linked || inside.file_name().is_none() {
            return Err(Error::OutsideProject(path.into()));
        }
        Ok(self.root.join(inside))
    }

    fn inside(&self, path: &str, full: PathBuf) -> Result<PathBuf, Error> {
        if full.starts_with(&self.root) {
            Ok(full)
        } else {
            Err(Error::OutsideProject(path.into()))
        }
    }
}

/// The path in what is left of `file:///C:/shop`. Elsewhere slashes in front mean nothing.
fn without_url_slashes(path: &str) -> &Path {
    let rest = Path::new(path.trim_start_matches('/'));
    let has_drive = matches!(rest.components().next(), Some(Component::Prefix(_)));
    if has_drive { rest } else { Path::new(path) }
}

/// A canonical path as people and other programs write it. On Windows the canonical form starts
/// with `\\?\`, which many programs do not understand. Inside the core it stays, because only
/// that form can name every file, for example one with a very long path.
pub fn plain(path: &Path) -> &Path {
    dunce::simplified(path)
}

pub fn text(path: &str, bytes: Vec<u8>) -> Result<String, Error> {
    match String::from_utf8(bytes) {
        Ok(text) if !text.contains('\0') => Ok(text),
        _ => Err(Error::NotText(path.into())),
    }
}

/// Accepts only names one below the other: no `..`, no root, no drive.
fn relative(path: &str) -> Result<&Path, Error> {
    let path = Path::new(path);
    let mut parts = path.components();
    if parts.all(|part| matches!(part, Component::Normal(_))) {
        Ok(path)
    } else {
        Err(Error::OutsideProject(path.display().to_string()))
    }
}

pub fn failed(path: &str, error: io::Error) -> Error {
    match error.kind() {
        io::ErrorKind::NotFound => Error::NotFound(path.into()),
        io::ErrorKind::AlreadyExists => Error::AlreadyExists(path.into()),
        _ => Error::File(path.into(), error),
    }
}

/// Changes whenever the text does. Only good for comparing within one run of the app.
fn stamp(bytes: &[u8]) -> String {
    let mut hasher = DefaultHasher::new();
    bytes.hash(&mut hasher);
    format!("{:016x}-{:x}", hasher.finish(), bytes.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use aakaar_protocol::ErrorCode;

    fn project() -> (tempfile::TempDir, Project) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap().join("project");
        fs::create_dir(&root).unwrap();
        (dir, Project::open(root).unwrap())
    }

    fn code<T>(result: Result<T, Error>) -> ErrorCode {
        result.err().expect("an error").code()
    }

    #[test]
    fn lists_folders_first_and_marks_what_git_ignores() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        for folder in [".git", "src", "node_modules/react", "Assets"] {
            fs::create_dir_all(root.join(folder)).unwrap();
        }
        for file in ["b.ts", "A.ts", ".env", "node_modules/react/index.js"] {
            fs::write(root.join(file), "").unwrap();
        }
        fs::write(root.join(".gitignore"), "node_modules\n.env\n").unwrap();
        let project = Project::open(root).unwrap();
        let list = |path: &str| -> Vec<(String, bool)> {
            let entries = project.list(path).unwrap();
            entries.into_iter().map(|e| (e.name, e.ignored)).collect()
        };
        let expected = [
            ("Assets", false),
            ("node_modules", true),
            ("src", false),
            (".env", true),
            (".gitignore", false),
            ("A.ts", false),
            ("b.ts", false),
        ];
        assert_eq!(
            list(""),
            expected.map(|(name, ignored)| (name.into(), ignored))
        );
        assert_eq!(list("node_modules/react"), [("index.js".to_string(), true)]);
        assert_eq!(code(project.list("missing")), ErrorCode::NotFound);
    }

    #[test]
    fn a_write_needs_the_stamp_of_the_text_it_changes() {
        let (_dir, project) = project();
        let file = project.root.join("a.txt");
        fs::write(&file, "one").unwrap();
        let first = project.read("a.txt").unwrap();
        assert_eq!(first.text, "one");
        let second = project.write("a.txt", "two", &first.stamp).unwrap();
        assert_eq!(project.read("a.txt").unwrap().stamp, second);

        fs::write(&file, "2wo").unwrap(); // Another program, same length.
        assert_eq!(
            code(project.write("a.txt", "three", &second)),
            ErrorCode::Conflict
        );
        assert_eq!(fs::read_to_string(&file).unwrap(), "2wo");

        fs::remove_file(&file).unwrap();
        assert_eq!(
            code(project.write("a.txt", "four", &second)),
            ErrorCode::NotFound
        );
        let left = fs::read_dir(&project.root).unwrap().count();
        assert_eq!(left, 0, "temporary files were left behind");
    }

    #[test]
    fn refuses_what_is_not_text() {
        let (_dir, project) = project();
        fs::write(project.root.join("image.png"), [0x89, b'P', 0, 1]).unwrap();
        fs::write(project.root.join("latin.txt"), [b'a', 0xe9]).unwrap();
        fs::create_dir(project.root.join("folder")).unwrap();
        let large = fs::File::create(project.root.join("large.txt")).unwrap();
        large.set_len(MAX_TEXT + 1).unwrap();
        for path in ["image.png", "latin.txt", "folder"] {
            assert_eq!(code(project.read(path)), ErrorCode::NotText, "{path}");
        }
        assert_eq!(code(project.read("large.txt")), ErrorCode::TooLarge);
    }

    #[test]
    fn creates_and_renames_without_replacing_anything() {
        let (_dir, project) = project();
        project.create("src", EntryKind::Folder).unwrap();
        project.create("src/a.ts", EntryKind::File).unwrap();
        project.create("src/b.ts", EntryKind::File).unwrap();
        let again = project.create("src/a.ts", EntryKind::File);
        assert_eq!(code(again), ErrorCode::AlreadyExists);
        assert_eq!(
            code(project.rename("src/a.ts", "src/b.ts")),
            ErrorCode::AlreadyExists
        );
        assert_eq!(
            code(project.rename("src/none", "src/c")),
            ErrorCode::NotFound
        );
        project.rename("src/a.ts", "c.ts").unwrap();
        assert!(project.root.join("c.ts").exists());
        assert!(!project.root.join("src/a.ts").exists());
    }

    #[test]
    fn refuses_paths_that_leave_the_project() {
        let (dir, project) = project();
        fs::write(dir.path().join("secret"), "s").unwrap();
        for path in ["../secret", "src/../../secret", "/etc/passwd", "."] {
            assert_eq!(
                code(project.read(path)),
                ErrorCode::OutsideProject,
                "{path}"
            );
            let create = project.create(path, EntryKind::File);
            assert_eq!(code(create), ErrorCode::OutsideProject, "{path}");
        }
        assert_eq!(code(project.delete("")), ErrorCode::OutsideProject);
        assert_eq!(code(project.rename("", "x")), ErrorCode::OutsideProject);
    }

    #[test]
    fn knows_the_files_that_output_names() {
        let (dir, project) = project();
        fs::create_dir(project.root.join("src")).unwrap();
        fs::write(project.root.join("src/a.ts"), "").unwrap();
        fs::write(dir.path().join("out.ts"), "").unwrap();
        let full = plain(&project.root).join("src/a.ts").display().to_string();
        for path in [
            "src/a.ts",
            "./src/a.ts",
            "src//a.ts",
            &full,
            &format!("//{full}"),
            &format!("///{}", full.replace('\\', "/")),
        ] {
            assert_eq!(project.named(path).as_deref(), Some("src/a.ts"), "{path}");
        }
        let outside = dir.path().join("out.ts").display().to_string();
        for path in ["src", "", ".", "/", "src/b.ts", "../out.ts", &outside] {
            assert_eq!(project.named(path), None, "{path}");
        }
    }

    /// With junctions: other links need administrator rights on Windows.
    #[cfg(windows)]
    #[test]
    fn refuses_junctions_that_lead_out() {
        let (dir, project) = project();
        let outside = dir.path().join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("secret"), "s").unwrap();
        let link = project.root.join("out");
        let made = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .args([plain(&link), plain(&outside)])
            .output();
        assert!(made.unwrap().status.success());
        let refused = [
            code(project.read("out/secret")),
            code(project.list("out")),
            code(project.create("out/new", EntryKind::File)),
            code(project.delete("out/secret")),
            code(project.rename("out/secret", "mine")),
            code(project.unlinked("out/secret")),
        ];
        assert_eq!(refused, [ErrorCode::OutsideProject; 6]);
        assert_eq!(fs::read_to_string(outside.join("secret")).unwrap(), "s");
    }

    #[cfg(unix)]
    #[test]
    fn refuses_links_that_lead_out_and_keeps_links_inside() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let (dir, project) = project();
        let outside = dir.path().join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("secret"), "s").unwrap();
        symlink(&outside, project.root.join("out")).unwrap();
        symlink(outside.join("secret"), project.root.join("file")).unwrap();
        let refused = [
            code(project.read("out/secret")),
            code(project.read("file")),
            code(project.write("file", "x", "")),
            code(project.list("out")),
            code(project.create("out/new", EntryKind::File)),
            code(project.rename("out/secret", "mine")),
            code(project.delete("out/secret")),
        ];
        assert_eq!(refused, [ErrorCode::OutsideProject; 7]);
        assert_eq!(fs::read_to_string(outside.join("secret")).unwrap(), "s");
        project.rename("file", "link").unwrap(); // The link itself is in the project.

        let real = project.root.join("run.sh");
        fs::write(&real, "echo 1").unwrap();
        fs::set_permissions(&real, fs::Permissions::from_mode(0o751)).unwrap();
        symlink("run.sh", project.root.join("alias")).unwrap();
        let base = project.read("alias").unwrap().stamp;
        project.write("alias", "echo 2", &base).unwrap();
        assert!(project.root.join("alias").is_symlink());
        assert_eq!(fs::read_to_string(&real).unwrap(), "echo 2");
        assert_eq!(
            fs::metadata(&real).unwrap().permissions().mode() & 0o777,
            0o751
        );

        fs::set_permissions(&real, fs::Permissions::from_mode(0o444)).unwrap();
        let base = project.read("run.sh").unwrap().stamp;
        assert_eq!(
            code(project.write("run.sh", "no", &base)),
            ErrorCode::Internal
        );
    }
}
