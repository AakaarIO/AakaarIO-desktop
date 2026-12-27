//! `app.db`: opened with migrations driven by SQLite's `user_version`.

use std::path::Path;

use rusqlite::Connection;

use crate::Error;

/// Applied in order. Entry `n` takes the database from version `n` to `n + 1`.
/// Never edit an entry that has shipped; add a new one.
const MIGRATIONS: &[&str] = &["CREATE TABLE projects (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        opened_at TEXT
    ) STRICT;"];

pub fn open(path: &Path) -> Result<Connection, Error> {
    let mut db = Connection::open(path)?;
    db.pragma_update(None, "journal_mode", "WAL")?;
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
