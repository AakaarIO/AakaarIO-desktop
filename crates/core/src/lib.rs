//! The headless core. The Tauri window and the CLI are both thin clients of [`Core`].

mod db;
mod lsp;
mod preview;
mod sandbox;
mod terminal;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aakaar_protocol::{AppInfo, LabEvent, PreviewStarted, Request, Stream, Tick};
use lsp::LanguageServer;
use serde_json::Value;
use terminal::Terminal;
use tokio::task::JoinHandle;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("no app-data folder for this user; set AAKAAR_DATA_DIR")]
    NoDataDir,
    #[error("app.db is version {found}, this app supports up to {supported}; update the app")]
    DatabaseTooNew { found: u32, supported: u32 },
    #[error("no terminal is open")]
    NoTerminal,
    #[error("no language server is running")]
    NoLanguageServer,
    #[error("database: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Json(#[from] serde_json::Error),
}

pub struct Core {
    data_dir: PathBuf,
    db: Mutex<rusqlite::Connection>,
    preview: Mutex<Option<preview::PreviewProxy>>,
    /// The subscription owns the terminal; this only finds it for input.
    terminal: Mutex<Weak<Terminal>>,
    language_server: Mutex<Weak<LanguageServer>>,
}

/// What a stream sends. Bytes stay bytes: as JSON they would be several times larger.
pub enum Event {
    Json(Value),
    Bytes(Vec<u8>),
}

impl Core {
    /// Opens the core on this user's app-data folder, or on `AAKAAR_DATA_DIR` if it is set.
    pub fn open_default() -> Result<Self, Error> {
        let dir = match std::env::var_os("AAKAAR_DATA_DIR") {
            Some(dir) => PathBuf::from(dir),
            None => directories::ProjectDirs::from("com", "AakaarIO", "Aakaar")
                .ok_or(Error::NoDataDir)?
                .data_dir()
                .to_path_buf(),
        };
        Self::open(&dir)
    }

    pub fn open(data_dir: &Path) -> Result<Self, Error> {
        std::fs::create_dir_all(data_dir)?;
        let db = db::open(&data_dir.join("app.db"))?;
        Ok(Self {
            data_dir: data_dir.to_path_buf(),
            db: Mutex::new(db),
            preview: Mutex::default(),
            terminal: Mutex::default(),
            language_server: Mutex::default(),
        })
    }

    /// Runs one command. Every transport calls this, so they cannot drift apart.
    pub async fn handle(&self, request: Request) -> Result<Value, Error> {
        Ok(match request {
            Request::AppInfo => serde_json::to_value(self.app_info())?,
            Request::PreviewStart { upstream } => {
                let proxy = preview::PreviewProxy::start(upstream).await?;
                let port = proxy.port;
                *lock(&self.preview) = Some(proxy);
                serde_json::json!(PreviewStarted { port })
            }
            Request::TerminalInput { data } => serde_json::json!(self.terminal()?.input(&data)?),
            Request::TerminalResize { cols, rows } => {
                serde_json::json!(self.terminal()?.resize(cols, rows)?)
            }
            Request::TerminalAck { bytes } => {
                serde_json::json!(self.terminal()?.acknowledge(bytes as usize))
            }
            Request::LspSend { message } => {
                let server = lock(&self.language_server).upgrade();
                serde_json::json!(server.ok_or(Error::NoLanguageServer)?.send(&message)?)
            }
            Request::LabReport { text } => {
                serde_json::json!(std::fs::write(self.data_dir.join("lab-report.json"), text)?)
            }
        })
    }

    /// Starts a stream. It stops when the returned [`Subscription`] is dropped.
    /// Must be called inside a Tokio runtime.
    pub fn subscribe(
        &self,
        stream: Stream,
        send: impl Fn(Event) + Send + 'static,
    ) -> Result<Subscription, Error> {
        Ok(match stream {
            Stream::Tick => Subscription::Task(tokio::spawn(async move {
                let mut timer = tokio::time::interval(Duration::from_secs(1));
                let mut count: u32 = 0;
                loop {
                    timer.tick().await;
                    count = count.wrapping_add(1);
                    send(Event::Json(serde_json::json!(Tick { count })));
                }
            })),
            Stream::Terminal {
                cols,
                rows,
                frame_ms,
            } => {
                let frame = Duration::from_millis(frame_ms.into());
                let terminal =
                    Terminal::open(cols, rows, frame, move |bytes| send(Event::Bytes(bytes)))?;
                let terminal = Arc::new(terminal);
                *lock(&self.terminal) = Arc::downgrade(&terminal);
                Subscription::Terminal(terminal)
            }
            Stream::Lsp { root } => {
                let command = LanguageServer::lab_command(Path::new(&root))?;
                let forward = move |message| send(Event::Json(Value::String(message)));
                let server = Arc::new(LanguageServer::start(command, forward)?);
                *lock(&self.language_server) = Arc::downgrade(&server);
                Subscription::LanguageServer(server)
            }
            Stream::LabEvents {
                per_second,
                frame_ms,
            } => Subscription::Task(tokio::spawn(lab_events(per_second, frame_ms, send))),
        })
    }

    fn terminal(&self) -> Result<Arc<Terminal>, Error> {
        lock(&self.terminal).upgrade().ok_or(Error::NoTerminal)
    }

    pub fn app_info(&self) -> AppInfo {
        AppInfo {
            version: env!("CARGO_PKG_VERSION").into(),
            os: std::env::consts::OS.into(),
            arch: std::env::consts::ARCH.into(),
            data_dir: self.data_dir.display().to_string(),
        }
    }

    /// Runs SQLite's own check and returns the schema version.
    pub fn check_database(&self) -> Result<u32, Error> {
        let db = self.db();
        db.query_row("PRAGMA quick_check", [], |row| row.get::<_, String>(0))
            .and_then(|result| match result.as_str() {
                "ok" => Ok(()),
                _ => Err(rusqlite::Error::InvalidQuery),
            })?;
        db::version(&db)
    }

    fn db(&self) -> MutexGuard<'_, rusqlite::Connection> {
        lock(&self.db)
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Keeps a stream going. Dropping it ends the stream and whatever feeds it.
pub enum Subscription {
    Task(JoinHandle<()>),
    #[allow(private_interfaces)]
    Terminal(Arc<Terminal>),
    #[allow(private_interfaces)]
    LanguageServer(Arc<LanguageServer>),
}

impl Drop for Subscription {
    fn drop(&mut self) {
        if let Self::Task(task) = self {
            task.abort();
        }
    }
}

async fn lab_events(per_second: u32, frame_ms: u32, send: impl Fn(Event)) {
    let start = tokio::time::Instant::now();
    let mut timer = tokio::time::interval(Duration::from_millis(frame_ms.max(1).into()));
    let mut seq: u32 = 0;
    loop {
        timer.tick().await;
        let due = (start.elapsed().as_secs_f64() * f64::from(per_second)) as u32;
        let since_epoch = SystemTime::now().duration_since(UNIX_EPOCH);
        let sent_ms = since_epoch.unwrap_or_default().as_secs_f64() * 1000.0;
        let events: Vec<LabEvent> = (seq..due)
            .map(|seq| LabEvent {
                seq,
                sent_ms,
                kind: "assistant_message".into(),
                text: "a few words of streamed text".into(),
            })
            .collect();
        seq = due;
        if frame_ms == 0 {
            for event in events {
                send(Event::Json(serde_json::json!([event])));
            }
        } else if !events.is_empty() {
            send(Event::Json(serde_json::json!(events)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn app_info_reports_the_data_dir() {
        let dir = tempfile::tempdir().unwrap();
        let core = Core::open(&dir.path().join("new")).unwrap();
        let info = core.handle(Request::AppInfo).await.unwrap();
        assert_eq!(info["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(
            info["data_dir"],
            dir.path().join("new").display().to_string()
        );
        assert_eq!(core.check_database().unwrap(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn ticks_until_dropped() {
        let dir = tempfile::tempdir().unwrap();
        let core = Core::open(dir.path()).unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let send = move |event| {
            if let Event::Json(tick) = event {
                let _ = tx.send(tick);
            }
        };
        let subscription = core.subscribe(Stream::Tick, send).unwrap();
        for expected in 1..=3 {
            assert_eq!(rx.recv().await.unwrap()["count"], expected);
        }
        drop(subscription);
        assert!(rx.recv().await.is_none());
    }
}
