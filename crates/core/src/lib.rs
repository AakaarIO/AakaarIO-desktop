//! The headless core. The Tauri window and the CLI are both thin clients of [`Core`].

mod db;
#[cfg_attr(
    not(feature = "lab"),
    expect(
        dead_code,
        reason = "only the lab has streams that take input, until P1-7"
    )
)]
mod input;
#[cfg(feature = "lab")]
mod lab;
#[cfg(feature = "lab")]
mod sandbox;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use aakaar_protocol::{AppInfo, ErrorCode, ErrorInfo, PROTOCOL_VERSION, Request, Stream, Tick};
use serde_json::{Value, json};
use tokio::task::JoinHandle;

/// The app's one name on this computer: the window's identifier and the data folder.
/// `src-tauri/tauri.conf.json` has to repeat it for the installers; a test compares them.
pub const APP_ID: &str = "com.aakaario.desktop";

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("no app-data folder for this user; set AAKAAR_DATA_DIR")]
    NoDataDir,
    #[error("app.db is version {found}, this app supports up to {supported}; update the app")]
    DatabaseTooNew { found: u32, supported: u32 },
    #[error("{0}")]
    BadRequest(serde_json::Error),
    #[error("stream {0} has ended")]
    StreamGone(u32),
    #[error("database: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Json(#[from] serde_json::Error),
}

impl Error {
    pub fn code(&self) -> ErrorCode {
        match self {
            Self::BadRequest(_) => ErrorCode::BadRequest,
            Self::StreamGone(_) => ErrorCode::StreamGone,
            _ => ErrorCode::Internal,
        }
    }

    pub fn info(&self) -> ErrorInfo {
        ErrorInfo {
            code: self.code(),
            message: self.to_string(),
        }
    }
}

pub struct Core {
    data_dir: PathBuf,
    next_stream: AtomicU32,
    inputs: input::Inputs,
    db: Mutex<rusqlite::Connection>,
    #[cfg(feature = "lab")]
    lab: lab::Lab,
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
            None => directories::BaseDirs::new()
                .ok_or(Error::NoDataDir)?
                .data_dir()
                .join(APP_ID),
        };
        Self::at(&dir)
    }

    pub fn at(data_dir: &Path) -> Result<Self, Error> {
        std::fs::create_dir_all(data_dir)?;
        let db = db::open(&data_dir.join("app.db"))?;
        Ok(Self {
            data_dir: data_dir.to_path_buf(),
            db: Mutex::new(db),
            next_stream: AtomicU32::new(1),
            inputs: input::Inputs::default(),
            #[cfg(feature = "lab")]
            lab: lab::Lab::default(),
        })
    }

    /// Runs one command as a client sent it. Every transport calls this, so they cannot
    /// drift apart.
    pub async fn call(&self, request: Value) -> Result<Value, ErrorInfo> {
        let request = serde_json::from_value(request).map_err(Error::BadRequest);
        let result = async { self.handle(request?).await };
        result.await.map_err(|error| error.info())
    }

    pub async fn handle(&self, request: Request) -> Result<Value, Error> {
        Ok(match request {
            Request::AppInfo => serde_json::to_value(self.app_info())?,
            Request::Write { id, data } => json!(self.inputs.write(id, data).await?),
            #[cfg(feature = "lab")]
            Request::Lab(request) => self.lab.handle(request, &self.data_dir).await?,
        })
    }

    /// Starts a stream as a client asked for it.
    pub fn open(
        &self,
        stream: Value,
        send: impl Fn(Event) + Send + 'static,
    ) -> Result<Subscription, ErrorInfo> {
        let stream = serde_json::from_value(stream).map_err(Error::BadRequest);
        let result = stream.and_then(|stream| self.subscribe(stream, send));
        result.map_err(|error| error.info())
    }

    /// Starts a stream. It is live when this returns, and stops when the [`Subscription`] is
    /// dropped. Must be called inside a Tokio runtime.
    pub fn subscribe(
        &self,
        stream: Stream,
        send: impl Fn(Event) + Send + 'static,
    ) -> Result<Subscription, Error> {
        let id = self.next_stream.fetch_add(1, Ordering::Relaxed);
        let feed: Box<dyn Send> = match stream {
            Stream::Tick => Task::boxed(tokio::spawn(async move {
                let mut timer = tokio::time::interval(Duration::from_secs(1));
                let mut count: u32 = 0;
                loop {
                    timer.tick().await;
                    count = count.wrapping_add(1);
                    send(Event::Json(json!(Tick { count })));
                }
            })),
            #[cfg(feature = "lab")]
            Stream::Lab(stream) => self.lab.subscribe(id, stream, &self.inputs, send)?,
        };
        Ok(Subscription { id, _feed: feed })
    }

    pub fn app_info(&self) -> AppInfo {
        AppInfo {
            version: env!("CARGO_PKG_VERSION").into(),
            protocol: PROTOCOL_VERSION,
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
pub struct Subscription {
    /// Unique in this core. Commands name the stream by it.
    pub id: u32,
    _feed: Box<dyn Send>,
}

/// A task that ends when this is dropped.
struct Task(JoinHandle<()>);

impl Task {
    fn boxed(task: JoinHandle<()>) -> Box<dyn Send> {
        Box::new(Self(task))
    }
}

impl Drop for Task {
    fn drop(&mut self) {
        self.0.abort();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn app_info_reports_the_data_dir() {
        let dir = tempfile::tempdir().unwrap();
        let core = Core::at(&dir.path().join("new")).unwrap();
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
        let core = Core::at(dir.path()).unwrap();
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
