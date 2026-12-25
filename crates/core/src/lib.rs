//! The headless core. The Tauri window and the CLI are both thin clients of [`Core`].

mod db;
mod preview;

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use aakaar_protocol::{AppInfo, PreviewStarted, Request, Stream, Tick};
use serde_json::Value;
use tokio::task::JoinHandle;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("no app-data folder for this user; set AAKAAR_DATA_DIR")]
    NoDataDir,
    #[error("app.db is version {found}, this app supports up to {supported}; update the app")]
    DatabaseTooNew { found: u32, supported: u32 },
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
        })
    }

    /// Runs one command. Every transport calls this, so they cannot drift apart.
    pub async fn handle(&self, request: Request) -> Result<Value, Error> {
        Ok(match request {
            Request::AppInfo => serde_json::to_value(self.app_info())?,
            Request::PreviewStart { upstream } => {
                let proxy = preview::PreviewProxy::start(upstream).await?;
                let port = proxy.port;
                *self.preview.lock().unwrap_or_else(PoisonError::into_inner) = Some(proxy);
                serde_json::json!(PreviewStarted { port })
            }
        })
    }

    /// Starts a stream. It stops when the returned [`Subscription`] is dropped.
    /// Must be called inside a Tokio runtime.
    pub fn subscribe(&self, stream: Stream, send: impl Fn(Value) + Send + 'static) -> Subscription {
        Subscription(match stream {
            Stream::Tick => tokio::spawn(async move {
                let mut timer = tokio::time::interval(Duration::from_secs(1));
                let mut count: u32 = 0;
                loop {
                    timer.tick().await;
                    count = count.wrapping_add(1);
                    send(serde_json::json!(Tick { count }));
                }
            }),
        })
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
        self.db.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

pub struct Subscription(JoinHandle<()>);

impl Drop for Subscription {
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
        let subscription = core.subscribe(Stream::Tick, move |event| {
            let _ = tx.send(event);
        });
        for expected in 1..=3 {
            assert_eq!(rx.recv().await.unwrap()["count"], expected);
        }
        drop(subscription);
        assert!(rx.recv().await.is_none());
    }
}
