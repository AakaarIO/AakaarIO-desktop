//! `app.db`: opened with migrations driven by SQLite's `user_version`.

use std::path::Path;

use aakaar_protocol::Project;
use rusqlite::{Connection, OptionalExtension};

use crate::Error;

/// Applied in order. Entry `n` takes the database from version `n` to `n + 1`.
/// Never edit an entry that has shipped; add a new one.
const MIGRATIONS: &[&str] = &[
    "CREATE TABLE projects (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        opened_at TEXT
    ) STRICT;",
    "CREATE TABLE project_state (
        project INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (project, key)
    ) STRICT, WITHOUT ROWID;",
    "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;",
];

pub fn load_setting(db: &Connection, key: &str) -> Result<Option<String>, Error> {
    let mut query = db.prepare_cached("SELECT value FROM settings WHERE key = ?1")?;
    Ok(query.query_row([key], |row| row.get(0)).optional()?)
}

pub fn save_setting(db: &Connection, key: &str, value: &str) -> Result<(), Error> {
    let sql = "INSERT INTO settings (key, value) VALUES (?1, ?2)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value";
    db.prepare_cached(sql)?.execute((key, value))?;
    Ok(())
}

/// Adds a project, or finds it by its folder, and notes that it was opened now.
pub fn open_project(db: &Connection, name: &str, root: &str) -> Result<Project, Error> {
    let sql = "INSERT INTO projects (name, path, opened_at)
        VALUES (?1, ?2, strftime('%Y-%m-%d %H:%M:%f', 'now'))
        ON CONFLICT (path) DO UPDATE SET opened_at = excluded.opened_at
        RETURNING id, name, path";
    let project = db.query_row(sql, (name, root), |row| {
        Ok(Project {
            id: row.get(0)?,
            name: row.get(1)?,
            root: row.get(2)?,
        })
    });
    Ok(project?)
}

/// Name and folder of every project that was ever opened, the latest first.
pub fn recent_projects(db: &Connection) -> Result<Vec<(String, String)>, Error> {
    let sql = "SELECT name, path FROM projects WHERE opened_at IS NOT NULL
        ORDER BY opened_at DESC, id DESC";
    let mut query = db.prepare_cached(sql)?;
    let rows = query.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn load_state(db: &Connection, project: u32, key: &str) -> Result<Option<String>, Error> {
    let sql = "SELECT value FROM project_state WHERE project = ?1 AND key = ?2";
    let mut query = db.prepare_cached(sql)?;
    Ok(query
        .query_row((project, key), |row| row.get(0))
        .optional()?)
}

pub fn save_state(db: &Connection, project: u32, key: &str, value: &str) -> Result<(), Error> {
    let sql = "INSERT INTO project_state (project, key, value) VALUES (?1, ?2, ?3)
        ON CONFLICT (project, key) DO UPDATE SET value = excluded.value";
    db.prepare_cached(sql)?.execute((project, key, value))?;
    Ok(())
}

pub fn open(path: &Path) -> Result<Connection, Error> {
    let mut db = Connection::open(path)?;
    db.pragma_update(None, "journal_mode", "WAL")?;
    // Safe with WAL: a power cut can lose the last moments, never break the database.
    db.pragma_update(None, "synchronous", "NORMAL")?;
    db.pragma_update(None, "foreign_keys", true)?;
    migrate(&mut db, MIGRATIONS)?;
    Ok(db)
}

pub fn version(db: &Connection) -> Result<u32, Error> {
    Ok(db.pragma_query_value(None, "user_version", |row| row.get(0))?)
}

fn migrate(db: &mut Connection, migrations: &[&str]) -> Result<(), Error> {
    let current = version(db)?;
    let supported = migrations.len() as u32;
    if current > supported {
        return Err(Error::DatabaseTooNew {
            found: current,
            supported,
        });
    }
    for (sql, next) in migrations.iter().zip(1u32..).skip(current as usize) {
        let tx = db.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", next)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_once_and_reopens() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("app.db");
        let db = open(&path).unwrap();
        assert_eq!(version(&db).unwrap(), MIGRATIONS.len() as u32);
        db.execute("INSERT INTO projects (name, path) VALUES ('a', '/a')", [])
            .unwrap();
        drop(db);

        let db = open(&path).unwrap();
        let rows: i64 = db
            .query_row("SELECT count(*) FROM projects", [], |row| row.get(0))
            .unwrap();
        assert_eq!(rows, 1);
    }

    #[test]
    fn a_failed_migration_changes_nothing() {
        let mut db = Connection::open_in_memory().unwrap();
        let bad = &[
            "CREATE TABLE a (x);",
            "CREATE TABLE b (x); CREATE TABLE a (x);",
        ];
        assert!(migrate(&mut db, bad).is_err());
        assert_eq!(version(&db).unwrap(), 1);
        assert!(db.prepare("SELECT * FROM b").is_err());
    }

    #[test]
    fn refuses_a_database_from_a_newer_app() {
        let mut db = Connection::open_in_memory().unwrap();
        db.pragma_update(None, "user_version", 99).unwrap();
        assert!(matches!(
            migrate(&mut db, MIGRATIONS),
            Err(Error::DatabaseTooNew { found: 99, .. })
        ));
    }
}
