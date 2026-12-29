//! Git as a client sees it. Every test runs in a process of its own, where there is no `git` to
//! run and the person's Git settings are out of reach.

mod common;

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::time::Duration;

use aakaar_core::{Core, Event, Subscription};
use aakaar_protocol::{ErrorCode, ErrorInfo};
use serde_json::{Value, json};
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};
use tokio::time::timeout;

/// Where the real `git` is, if there is one: to check, and to play the person's own Git.
const GIT: &str = "AAKAAR_TEST_GIT";

fn alone(test: &str) -> Option<PathBuf> {
    common::alone(test, |process, home| {
        let path = std::env::var_os("PATH").unwrap_or_default();
        let mut folders = std::env::split_paths(&path);
        let git = folders.find_map(|folder| {
            let git = folder
                .join("git")
                .with_extension(std::env::consts::EXE_EXTENSION);
            git.is_file().then_some(git)
        });
        for (name, _) in std::env::vars_os() {
            if name.to_string_lossy().starts_with("GIT_") {
                process.env_remove(name);
            }
        }
        if cfg!(windows) {
            // Git for Windows has settings for the whole computer. These come before them.
            let settings = "[core]\nautocrlf = false\n[init]\ndefaultBranch = main\n";
            fs::create_dir_all(home.join("config/git")).unwrap();
            fs::write(home.join("config/git/config"), settings).unwrap();
        }
        process
            .env("PATH", home.join("no-programs"))
            .env("XDG_CONFIG_HOME", home.join("config"))
            .env(GIT, git.unwrap_or_default());
    })
}

/// The project "shop", and what the core says about it in Git.
struct Shop {
    core: Core,
    project: Value,
    root: PathBuf,
    states: UnboundedReceiver<Value>,
    _stream: Subscription,
}

impl Shop {
    /// Opens the project with these files in it.
    async fn open(home: &Path, files: &[(&str, &str)]) -> Self {
        assert!(Command::new("git").output().is_err(), "there is no git");
        let root = home.join("shop");
        write(&root, files);
        let (core, project) = common::open(home).await;
        let (tx, states) = unbounded_channel();
        let send = move |event| {
            if let Event::Json(state) = event {
                let _ = tx.send(state);
            }
        };
        let stream = json!({ "stream": "git", "project": project });
        let stream = core.open(stream, send).await.unwrap();
        let root = root.canonicalize().unwrap();
        Self {
            core,
            project,
            root,
            states,
            _stream: stream,
        }
    }

    /// The same with a repository, and with the files in its first commit.
    async fn with_commit(home: &Path, files: &[(&str, &str)]) -> Self {
        fs::write(
            home.join(".gitconfig"),
            "[user]\nname = Ada\nemail = ada@example.com\n",
        )
        .unwrap();
        let mut shop = Self::open(home, files).await;
        shop.run(json!({ "cmd": "git_start" })).await.unwrap();
        shop.stage(Value::Null).await;
        shop.commit("First").await.unwrap();
        shop.until(&[], &[]).await;
        shop
    }

    async fn run(&self, mut command: Value) -> Result<Value, ErrorInfo> {
        command["project"] = self.project.clone();
        self.core.call(command).await
    }

    async fn stage(&self, paths: Value) {
        let stage = json!({ "cmd": "git_stage", "paths": paths });
        self.run(stage).await.unwrap();
    }

    async fn unstage(&self, paths: Value) {
        let unstage = json!({ "cmd": "git_unstage", "paths": paths });
        self.run(unstage).await.unwrap();
    }

    async fn discard(&self, path: &str) -> Result<Value, ErrorInfo> {
        self.run(json!({ "cmd": "git_discard", "path": path }))
            .await
    }

    async fn commit(&self, message: &str) -> Result<Value, ErrorInfo> {
        self.run(json!({ "cmd": "git_commit", "message": message }))
            .await
    }

    async fn last(&self, path: &str) -> Result<Value, ErrorInfo> {
        self.run(json!({ "cmd": "git_last", "path": path })).await
    }

    async fn next(&mut self) -> Value {
        let next = timeout(Duration::from_secs(5), self.states.recv()).await;
        next.expect("a state in time").expect("the stream goes on")
    }

    /// Waits for a state with exactly these files, written like "added a.ts".
    async fn until(&mut self, staged: &[&str], changed: &[&str]) -> Value {
        let mut last = Value::Null;
        for _ in 0..50 {
            let next = timeout(Duration::from_secs(5), self.states.recv()).await;
            let Ok(Some(state)) = next else { break };
            let ready = state["state"] == "ready";
            if ready && list(&state["staged"]) == staged && list(&state["changed"]) == changed {
                return state;
            }
            last = state;
        }
        panic!("not {staged:?} and {changed:?} but {last:#}");
    }

    fn write(&self, files: &[(&str, &str)]) {
        write(&self.root, files);
    }

    fn read(&self, path: &str) -> String {
        fs::read_to_string(self.root.join(path)).unwrap()
    }

    /// Runs the real `git` in the project. None if this computer has none.
    fn try_git(&self, args: &[&str]) -> Option<Output> {
        let git = std::env::var_os(GIT).filter(|git| !git.is_empty())?;
        let git = Command::new(git)
            .args(args)
            .current_dir(&self.root)
            .output();
        Some(git.unwrap())
    }

    /// The same for something that works. Returns what it prints.
    fn git(&self, args: &[&str]) -> Option<String> {
        let git = self.try_git(args)?;
        let text = String::from_utf8(git.stdout).unwrap();
        let error = String::from_utf8_lossy(&git.stderr);
        assert!(git.status.success(), "{text}{error}");
        Some(text)
    }
}

fn write(root: &Path, files: &[(&str, &str)]) {
    for (path, text) in files {
        let file = root.join(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, text).unwrap();
    }
}

fn list(changes: &Value) -> Vec<String> {
    let files = changes["files"].as_array().into_iter().flatten();
    let text = |value: &Value| value.as_str().unwrap().to_owned();
    files
        .map(|file| format!("{} {}", text(&file["kind"]), text(&file["path"])))
        .collect()
}

#[tokio::test]
async fn starts_a_repository_and_makes_the_first_commit() {
    let Some(home) = alone("starts_a_repository_and_makes_the_first_commit") else {
        return;
    };
    let files = [
        (".gitignore", "dist\n"),
        ("dist/app.js", ""),
        ("src/a.ts", "a\n"),
    ];
    let mut shop = Shop::open(&home, &files).await;
    assert_eq!(shop.next().await, json!({ "state": "none" }));
    let error = shop.commit("First").await.unwrap_err();
    assert_eq!(error.message, "This project has no Git repository");

    shop.run(json!({ "cmd": "git_start" })).await.unwrap();
    let new = ["added .gitignore", "added src/a.ts"];
    let state = shop.until(&[], &new).await;
    assert_eq!(state["branch"], "main");
    assert_eq!(state["head"], Value::Null);
    let error = shop.run(json!({ "cmd": "git_start" })).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::Git, "there is one already");

    let error = shop.commit("First").await.unwrap_err();
    assert!(error.message.starts_with("Nothing is staged"), "{error:?}");
    shop.stage(Value::Null).await;
    shop.until(&new, &[]).await;
    let error = shop.commit(" \n").await.unwrap_err();
    assert_eq!(error.message, "A commit needs a message");

    // Nobody has said who makes the commit.
    let error = shop.commit("First").await.unwrap_err();
    assert_eq!(error.code, ErrorCode::NoAuthor);
    let author = |name: &str, email: &str| json!({ "cmd": "save_git_author", "author": { "name": name, "email": email } });
    let error = shop.run(author("Ada", " ")).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::Git);
    shop.run(author("Ada", "ada@example.com")).await.unwrap();
    shop.commit("First").await.unwrap();
    let state = shop.until(&[], &[]).await;
    assert_eq!(state["head"].as_str().map(str::len), Some(40));
    assert!(
        !home.join(".gitconfig").exists(),
        "their settings are theirs"
    );
}

#[tokio::test]
async fn stages_and_unstages_files() {
    let Some(home) = alone("stages_and_unstages_files") else {
        return;
    };
    let files = [("[id].ts", "one\n"), ("d.ts", "one\n"), ("old/gone.ts", "")];
    let mut shop = Shop::with_commit(&home, &files).await;
    shop.write(&[("[id].ts", "two\n"), ("d.ts", "two\n"), ("new.ts", "")]);
    fs::remove_dir_all(shop.root.join("old")).unwrap();
    let all = [
        "changed [id].ts",
        "changed d.ts",
        "added new.ts",
        "deleted old/gone.ts",
    ];
    shop.until(&[], &all).await;

    // As a pattern, the name would be "i.ts" or "d.ts".
    shop.stage(json!(["[id].ts", "old/gone.ts"])).await;
    let state = shop.until(&[all[0], all[3]], &all[1..3]).await;
    assert_eq!(state["changed"]["count"], 2);
    shop.write(&[("[id].ts", "three\n")]);
    shop.until(&[all[0], all[3]], &all[..3]).await;
    shop.stage(json!(["d.ts"])).await;
    shop.until(&[all[0], all[1], all[3]], &[all[0], all[2]])
        .await;
    shop.unstage(json!(["[id].ts"])).await;
    shop.until(&[all[1], all[3]], &[all[0], all[2]]).await;

    shop.stage(Value::Null).await;
    shop.until(&all, &[]).await;
    shop.unstage(Value::Null).await;
    shop.until(&[], &all).await;
    assert_eq!(shop.read("[id].ts"), "three\n");
}

#[tokio::test]
async fn commits_what_is_staged_and_nothing_else() {
    let Some(home) = alone("commits_what_is_staged_and_nothing_else") else {
        return;
    };
    let mut shop = Shop::with_commit(&home, &[("a.ts", "one\n"), ("b.ts", "one\n")]).await;
    if cfg!(windows) {
        // Git for Windows compares times by the second. It would take the new `b.ts`, which is as
        // long as the old one, for the same file.
        tokio::time::sleep(Duration::from_millis(1100)).await;
    }
    shop.write(&[("a.ts", "two\n"), ("b.ts", "two\n")]);
    shop.stage(json!(["a.ts"])).await;
    shop.write(&[("a.ts", "three\n")]);
    shop.until(&["changed a.ts"], &["changed a.ts", "changed b.ts"])
        .await;
    shop.commit("Second\n\nWith a reason. \n\n\n")
        .await
        .unwrap();
    shop.until(&[], &["changed a.ts", "changed b.ts"]).await;
    assert_eq!(shop.last("a.ts").await.unwrap(), "two\n");
    assert_eq!(shop.last("b.ts").await.unwrap(), "one\n");
    assert_eq!(shop.last("c.ts").await.unwrap(), "");
    assert_eq!(
        shop.last("../c.ts").await.unwrap_err().code,
        ErrorCode::OutsideProject
    );

    // The same as `git` reads it.
    let Some(log) = shop.git(&["log", "--format=%an <%ae>|%cn|%B|%H"]) else {
        return eprintln!("skipped: this computer has no git");
    };
    let mut log = log.split('\u{0}');
    let log = log.next().unwrap();
    assert!(
        log.starts_with("Ada <ada@example.com>|Ada|Second\n\nWith a reason.\n|"),
        "{log}"
    );
    assert!(
        log.contains("\nAda <ada@example.com>|Ada|First\n|"),
        "{log}"
    );
    assert_eq!(shop.git(&["show", "HEAD:a.ts"]).unwrap(), "two\n");
    assert_eq!(
        shop.git(&["show", "--format=", "--name-only", "HEAD"])
            .unwrap(),
        "a.ts\n"
    );
    assert_eq!(
        shop.git(&["status", "--porcelain"]).unwrap(),
        " M a.ts\n M b.ts\n"
    );
    shop.git(&["fsck", "--strict"]).unwrap();
}

#[tokio::test]
async fn a_discarded_file_is_as_before_and_the_new_text_in_the_trash() {
    let Some(home) = alone("a_discarded_file_is_as_before_and_the_new_text_in_the_trash") else {
        return;
    };
    let files = [
        ("[id].ts", "one\n"),
        ("d.ts", "one\n"),
        ("old/gone.ts", "gone\n"),
    ];
    let mut shop = Shop::with_commit(&home, &files).await;
    let trashed = |file: PathBuf| fs::read_to_string(common::in_trash(&home, &file).unwrap());
    shop.write(&[("[id].ts", "two\n"), ("d.ts", "two\n"), ("new.ts", "new\n")]);
    fs::remove_dir_all(shop.root.join("old")).unwrap();
    shop.discard("[id].ts").await.unwrap();
    shop.discard("old/gone.ts").await.unwrap();
    shop.until(&[], &["changed d.ts", "added new.ts"]).await;
    assert_eq!(shop.read("[id].ts"), "one\n");
    assert_eq!(shop.read("old/gone.ts"), "gone\n");
    assert_eq!(shop.read("d.ts"), "two\n", "only the one named");
    assert_eq!(trashed(shop.root.join("[id].ts")).unwrap(), "two\n");

    shop.discard("new.ts").await.unwrap();
    assert!(!shop.root.join("new.ts").exists());
    assert_eq!(trashed(shop.root.join("new.ts")).unwrap(), "new\n");

    // Back to what was staged.
    shop.stage(json!(["d.ts"])).await;
    shop.write(&[("d.ts", "three\n")]);
    shop.discard("d.ts").await.unwrap();
    assert_eq!(shop.read("d.ts"), "two\n");
    shop.until(&["changed d.ts"], &[]).await;

    let error = shop.discard("old").await.unwrap_err();
    assert_eq!(error.message, "old is a folder now");
    for path in ["", "../data", "nothing.ts"] {
        assert!(shop.discard(path).await.is_err(), "{path}");
    }
    assert_eq!(shop.read("old/gone.ts"), "gone\n");
}

#[cfg(unix)]
#[tokio::test]
async fn nothing_is_read_or_written_through_a_link() {
    let Some(home) = alone("nothing_is_read_or_written_through_a_link") else {
        return;
    };
    let mut shop = Shop::with_commit(&home, &[("a.ts", "")]).await;
    let outside = home.join("outside");
    write(&outside, &[("secret.txt", "secret")]);
    std::os::unix::fs::symlink(&outside, shop.root.join("link")).unwrap();
    shop.until(&[], &["added link"]).await;
    let through = json!({ "cmd": "git_stage", "paths": ["link/secret.txt"] });
    for error in [
        shop.run(through).await.unwrap_err(),
        shop.discard("link/secret.txt").await.unwrap_err(),
    ] {
        assert_eq!(error.code, ErrorCode::OutsideProject);
    }
    // The link itself is a file to Git, and what it leads to is left alone.
    shop.stage(json!(["link"])).await;
    shop.until(&["added link"], &[]).await;
    shop.unstage(json!(["link"])).await;
    shop.discard("link").await.unwrap();
    shop.until(&[], &[]).await;
    assert!(outside.join("secret.txt").exists());
}

#[tokio::test]
async fn leaves_alone_what_only_the_git_command_can_do() {
    let Some(home) = alone("leaves_alone_what_only_the_git_command_can_do") else {
        return;
    };
    let files = [
        (".gitattributes", "*.psd filter=lfs\nplain.psd -filter\n"),
        ("a.ts", ""),
    ];
    let mut shop = Shop::with_commit(&home, &files).await;
    shop.write(&[
        ("logo.psd", "image"),
        ("plain.psd", "image"),
        ("a.ts", "new"),
    ]);
    shop.until(&[], &["changed a.ts", "added logo.psd", "added plain.psd"])
        .await;
    let all = json!({ "cmd": "git_stage", "paths": null });
    let error = shop.run(all).await.unwrap_err();
    assert_eq!(
        error.message,
        "logo.psd needs “lfs”, which works only with the git command"
    );
    shop.stage(json!(["a.ts", "plain.psd"])).await;
    shop.until(&["changed a.ts", "added plain.psd"], &["added logo.psd"])
        .await;

    fs::write(
        shop.root.join(".git/MERGE_HEAD"),
        format!("{}\n", "0".repeat(40)),
    )
    .unwrap();
    let error = shop.commit("Not yet").await.unwrap_err();
    assert!(
        error.message.contains("in the middle of a merge"),
        "{error:?}"
    );
}

#[tokio::test]
async fn follows_what_the_persons_own_git_does() {
    let Some(home) = alone("follows_what_the_persons_own_git_does") else {
        return;
    };
    let mut shop = Shop::with_commit(&home, &[("a.ts", "one\n"), ("b.ts", "one\n")]).await;
    if shop.git(&["--version"]).is_none() {
        return eprintln!("skipped: this computer has no git");
    }
    let git = |shop: &Shop, args: &[&str]| shop.git(args).unwrap();
    shop.write(&[("a.ts", "two\n")]);
    git(&shop, &["switch", "--quiet", "--create", "feature/x"]);
    git(&shop, &["add", "a.ts"]);
    assert_eq!(
        shop.until(&["changed a.ts"], &[]).await["branch"],
        "feature/x"
    );
    git(&shop, &["commit", "--quiet", "--message", "Two"]);
    let two = shop.until(&[], &[]).await["head"].clone();
    assert_eq!(two, git(&shop, &["rev-parse", "HEAD"]).trim());

    // A conflict is shown, left out of "stage all", and solved by staging the file.
    git(&shop, &["switch", "--quiet", "main"]);
    shop.write(&[("a.ts", "three\n")]);
    git(&shop, &["stash", "--quiet"]);
    git(&shop, &["merge", "--quiet", "feature/x"]);
    let pop = shop.try_git(&["stash", "pop"]).unwrap();
    assert!(!pop.status.success(), "it conflicts");
    let state = shop.until(&[], &["conflict a.ts"]).await;
    assert_eq!((&state["branch"], &state["head"]), (&json!("main"), &two));
    shop.stage(Value::Null).await;
    let error = shop.commit("Three").await.unwrap_err();
    assert!(error.message.contains("conflict"), "{error:?}");
    let error = shop.discard("a.ts").await.unwrap_err();
    assert!(error.message.contains("conflict"), "{error:?}");
    let both = shop.read("a.ts");
    assert!(both.contains("<<<<<<<"), "{both}");
    shop.write(&[("b.ts", "two\n")]);
    shop.discard("b.ts").await.unwrap();
    assert_eq!(
        (shop.read("a.ts"), shop.read("b.ts")),
        (both, "one\n".into())
    );
    shop.write(&[("a.ts", "three\n")]);
    shop.stage(json!(["a.ts"])).await;
    shop.commit("Three").await.unwrap();
    shop.until(&[], &[]).await;

    git(&shop, &["checkout", "--quiet", "--detach"]);
    let mut state = shop.next().await;
    while !state["branch"].is_null() {
        state = shop.next().await;
    }
    fs::remove_dir_all(shop.root.join(".git")).unwrap();
    while state["state"] != "none" {
        state = shop.next().await;
    }
    git(&shop, &["init", "--quiet"]);
    shop.until(&[], &["added a.ts", "added b.ts"]).await;
}

#[tokio::test]
async fn a_part_of_a_repository_says_where_that_is() {
    let Some(home) = alone("a_part_of_a_repository_says_where_that_is") else {
        return;
    };
    let mut shop = Shop::with_commit(&home, &[("web/a.ts", "")]).await;
    let web = shop.root.join("web").display().to_string();
    let open = json!({ "cmd": "open_project", "path": web });
    let web = shop.core.call(open).await.unwrap()["id"].clone();
    let (tx, mut states) = unbounded_channel();
    let send = move |event| {
        if let Event::Json(state) = event {
            let _ = tx.send(state);
        }
    };
    let stream = json!({ "stream": "git", "project": web });
    let _stream = shop.core.open(stream, send).await.unwrap();
    let folder = dunce::simplified(&shop.root).display().to_string();
    let state = timeout(Duration::from_secs(5), states.recv()).await;
    assert_eq!(
        state.unwrap().unwrap(),
        json!({ "state": "within", "folder": folder })
    );

    let start = json!({ "cmd": "git_start", "project": web });
    shop.core.call(start).await.unwrap();
    let state = timeout(Duration::from_secs(5), states.recv()).await;
    let state = state.unwrap().unwrap();
    assert_eq!(list(&state["changed"]), ["added a.ts"]);

    // The stream ends with its project; that of the other goes on.
    let close = json!({ "cmd": "close_project", "project": web });
    shop.core.call(close).await.unwrap();
    let end = timeout(Duration::from_secs(5), states.recv()).await;
    assert_eq!(end.unwrap(), None);
    shop.write(&[("b.ts", "")]);
    shop.until(&[], &["added b.ts"]).await;
}
