use std::{
    collections::{BTreeMap, HashSet},
    fs, io,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};

use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::Serialize;

use crate::photos;

/// The first version. Later changes are in `migrate`.
const SCHEMA: &str = "
    CREATE TABLE workspaces (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL
    ) STRICT;

    -- The details stay empty until detection fills them in.
    CREATE TABLE receipts (
        id INTEGER PRIMARY KEY,
        workspace_id INTEGER NOT NULL REFERENCES workspaces (id),
        photo TEXT NOT NULL UNIQUE,
        received_at INTEGER NOT NULL,
        detection TEXT NOT NULL DEFAULT 'pending'
            CHECK (detection IN ('pending', 'done', 'failed')),
        shop TEXT,
        product_type TEXT,
        purchased_on TEXT CHECK (purchased_on IS date(purchased_on)),
        total_minor INTEGER,
        currency TEXT,
        CHECK ((total_minor IS NULL) = (currency IS NULL))
    ) STRICT;
    CREATE INDEX receipts_by_workspace ON receipts (workspace_id, received_at);
";

#[derive(Debug)]
pub enum Error {
    NoOpenWorkspace,
    UnknownWorkspace,
    EmptyName,
    BeingAnalyzed,
    Database(rusqlite::Error),
    Io(io::Error),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoOpenWorkspace => f.write_str("No workspace is open"),
            Self::UnknownWorkspace => f.write_str("This workspace doesn't exist"),
            Self::EmptyName => f.write_str("Enter a name for the workspace"),
            Self::BeingAnalyzed => f.write_str("This receipt is being analyzed"),
            Self::Database(e) => e.fmt(f),
            Self::Io(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for Error {}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Self::Database(e)
    }
}

impl From<io::Error> for Error {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

type Result<T> = std::result::Result<T, Error>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    id: i64,
    name: String,
    created_at: i64,
    receipt_count: usize,
    /// Receipts with missing details, or that couldn't be read.
    incomplete: usize,
    last_received_at: Option<i64>,
    /// `YYYY-MM-DD`
    first_purchase: Option<String>,
    last_purchase: Option<String>,
    /// One for each currency.
    totals: Vec<Money>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    id: i64,
    name: String,
    /// Free text, as entered by the user.
    product_types: String,
    /// The types in that text.
    product_type_list: Vec<String>,
    /// The year that all purchases should be from.
    year: Option<i32>,
    receipts: Vec<Receipt>,
    metrics: Metrics,
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
enum Status {
    Pending,
    Analyzing,
    Complete,
    /// Detection found some of the details.
    Partial,
    /// Detection didn't work, or found nothing.
    Failed,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Receipt {
    id: i64,
    photo: PathBuf,
    received_at: i64,
    status: Status,
    shop: Option<String>,
    product_type: Option<String>,
    /// `YYYY-MM-DD`
    purchased_on: Option<String>,
    total: Option<Money>,
    /// The receipts that may be the same as this one.
    duplicates: Vec<i64>,
}

#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct Money {
    /// In the currency's smallest unit, such as cents, to add up exactly.
    pub minor: i64,
    pub currency: String,
}

#[derive(Serialize)]
struct Metrics {
    scanned: usize,
    partial: usize,
    failed: usize,
    /// Newest month first, one entry per currency.
    months: Vec<MonthTotal>,
}

#[derive(Serialize, PartialEq, Debug)]
struct MonthTotal {
    /// `YYYY-MM`
    month: String,
    total: Money,
}

/// What the AI found on a receipt, or the user entered.
#[derive(PartialEq, Debug)]
pub struct Details {
    pub shop: Option<String>,
    pub product_type: Option<String>,
    /// Kept only if it's a real `YYYY-MM-DD` date.
    pub purchased_on: Option<String>,
    pub total: Option<Money>,
}

/// A receipt to analyze.
pub struct Job {
    /// Identifies the receipt, because the database reuses the IDs of deleted ones.
    photo: String,
    workspace: i64,
    pub path: PathBuf,
    pub product_types: Vec<String>,
}

/// All workspaces, and which one is open. Scanning only works while one is.
pub struct Workspaces {
    db: Mutex<Connection>,
    photos_dir: PathBuf,
    open: Mutex<Option<i64>>,
    /// Photos being analyzed. Not stored, so that quitting can't leave any stuck.
    analyzing: Mutex<HashSet<String>>,
}

impl Workspaces {
    pub fn load(data_dir: &Path) -> Result<Self> {
        fs::create_dir_all(data_dir)?;
        let photos_dir = data_dir.join("photos");
        let mut db = Connection::open(data_dir.join("receipts.db"))?;
        db.pragma_update(None, "foreign_keys", true)?;
        migrate(&mut db, &photos_dir)?;
        Ok(Self {
            db: Mutex::new(db),
            photos_dir,
            open: Mutex::new(None),
            analyzing: Mutex::default(),
        })
    }

    fn db(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap()
    }

    pub fn list(&self) -> Result<Vec<Summary>> {
        let db = self.db();
        let mut query = db.prepare(
            "SELECT id, name, created_at, product_types FROM workspaces
             ORDER BY created_at DESC, id DESC",
        )?;
        let workspaces = query
            .query_map([], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })?
            .collect::<rusqlite::Result<Vec<(i64, String, i64, String)>>>()?;
        workspaces
            .into_iter()
            .map(|(id, name, created_at, product_types)| {
                let receipts = self.receipts(&db, id, &split_product_types(&product_types))?;
                Ok(summarize(id, name, created_at, &receipts))
            })
            .collect()
    }

    /// The receipts of a workspace, newest first, without their duplicates.
    fn receipts(
        &self,
        db: &Connection,
        workspace: i64,
        product_types: &[String],
    ) -> Result<Vec<Receipt>> {
        let mut query = db.prepare(
            "SELECT id, photo, received_at, detection, shop, product_type, purchased_on,
                total_minor, currency
             FROM receipts WHERE workspace_id = ?1 ORDER BY received_at DESC, id DESC",
        )?;
        let receipts = query.query_map([workspace], |row| {
            let analyzing = self.analyzing.lock().unwrap();
            read_receipt(row, &self.photos_dir, &analyzing, !product_types.is_empty())
        })?;
        Ok(receipts.collect::<rusqlite::Result<_>>()?)
    }

    /// Creates a workspace and opens it.
    pub fn create(&self, name: &str) -> Result<()> {
        let name = valid_name(name)?;
        let id = insert_workspace(&self.db(), name)?;
        *self.open.lock().unwrap() = Some(id);
        Ok(())
    }

    /// Changes the settings of the open workspace.
    pub fn update(&self, name: &str, product_types: &str, year: Option<i32>) -> Result<()> {
        let id = self.open_id().ok_or(Error::NoOpenWorkspace)?;
        self.db().execute(
            "UPDATE workspaces SET name = ?1, product_types = ?2, year = ?3 WHERE id = ?4",
            params![valid_name(name)?, product_types.trim(), year, id],
        )?;
        Ok(())
    }

    pub fn open(&self, id: i64) -> Result<()> {
        self.db()
            .query_row("SELECT 1 FROM workspaces WHERE id = ?1", [id], |_| Ok(()))
            .optional()?
            .ok_or(Error::UnknownWorkspace)?;
        *self.open.lock().unwrap() = Some(id);
        Ok(())
    }

    pub fn close(&self) {
        *self.open.lock().unwrap() = None;
    }

    pub fn open_id(&self) -> Option<i64> {
        *self.open.lock().unwrap()
    }

    pub fn is_open(&self) -> bool {
        self.open_id().is_some()
    }

    /// The open workspace with its receipts, newest first.
    pub fn current(&self) -> Result<Option<Workspace>> {
        self.open_id().map(|id| self.get(id)).transpose()
    }

    /// Any workspace, without opening it.
    pub fn get(&self, id: i64) -> Result<Workspace> {
        let db = self.db();
        let (name, product_types, year): (_, String, _) = db
            .query_row(
                "SELECT name, product_types, year FROM workspaces WHERE id = ?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?
            .ok_or(Error::UnknownWorkspace)?;
        let product_type_list = split_product_types(&product_types);
        let mut receipts = self.receipts(&db, id, &product_type_list)?;
        link_duplicates(&mut receipts);
        Ok(Workspace {
            id,
            name,
            product_type_list,
            product_types,
            year,
            metrics: metrics(&receipts),
            receipts,
        })
    }

    /// Stores a photo as a new receipt in the open workspace, and returns its ID.
    pub fn add_receipt(&self, photo: &[u8], extension: &str) -> Result<i64> {
        let id = self.open_id().ok_or(Error::NoOpenWorkspace)?;
        let saved = photos::save(&self.photos_dir, photo, extension)?;
        let inserted = insert_receipt(&self.db(), id, &saved);
        if inserted.is_err() {
            let _ = fs::remove_file(self.photos_dir.join(&saved.name));
        }
        Ok(inserted?)
    }

    /// Marks receipts of the open workspace as being analyzed. Skips those that already are.
    pub fn start_analysis(&self, ids: &[i64]) -> Result<Vec<Job>> {
        let workspace = self.open_id().ok_or(Error::NoOpenWorkspace)?;
        let db = self.db();
        let product_types: String = db.query_row(
            "SELECT product_types FROM workspaces WHERE id = ?1",
            [workspace],
            |row| row.get(0),
        )?;
        let product_types = split_product_types(&product_types);
        let mut photos = Vec::new();
        for id in ids {
            let photo: Option<String> = db
                .query_row(
                    "SELECT photo FROM receipts WHERE id = ?1 AND workspace_id = ?2",
                    [*id, workspace],
                    |row| row.get(0),
                )
                .optional()?;
            photos.extend(photo);
        }
        let mut analyzing = self.analyzing.lock().unwrap();
        photos.retain(|photo| analyzing.insert(photo.clone()));
        Ok(photos
            .into_iter()
            .map(|photo| Job {
                path: self.photos_dir.join(&photo),
                photo,
                workspace,
                product_types: product_types.clone(),
            })
            .collect())
    }

    /// Names of the other shops in the receipt's workspace, most common first. Leaves out
    /// receipts being analyzed, because their names are about to be replaced.
    pub fn known_shops(&self, job: &Job) -> Result<Vec<String>> {
        let db = self.db();
        let mut query = db.prepare(
            "SELECT shop, photo FROM receipts
             WHERE workspace_id = ?1 AND shop IS NOT NULL ORDER BY id",
        )?;
        let shops = query
            .query_map([job.workspace], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<rusqlite::Result<Vec<(String, String)>>>()?;
        let analyzing = self.analyzing.lock().unwrap();
        let mut counts = Vec::<(String, usize)>::new();
        for (shop, photo) in shops {
            if photo == job.photo || analyzing.contains(&photo) {
                continue;
            }
            match counts.iter_mut().find(|(known, _)| *known == shop) {
                Some((_, count)) => *count += 1,
                None => counts.push((shop, 1)),
            }
        }
        counts.sort_by_key(|(_, count)| std::cmp::Reverse(*count));
        Ok(counts.into_iter().map(|(shop, _)| shop).collect())
    }

    /// Replaces the details of a receipt in the open workspace with ones entered by hand.
    pub fn edit_receipt(&self, id: i64, details: &Details) -> Result<()> {
        let workspace = self.open_id().ok_or(Error::NoOpenWorkspace)?;
        let db = self.db();
        let photo: Option<String> = db
            .query_row(
                "SELECT photo FROM receipts WHERE id = ?1 AND workspace_id = ?2",
                [id, workspace],
                |row| row.get(0),
            )
            .optional()?;
        let Some(photo) = photo else { return Ok(()) };
        if self.analyzing.lock().unwrap().contains(&photo) {
            return Err(Error::BeingAnalyzed);
        }
        store_details(&db, &photo, details)?;
        Ok(())
    }

    /// Stores what was found, or that detection failed when there are no details.
    /// Returns whether the receipt still exists.
    pub fn finish_analysis(&self, job: &Job, details: Option<Details>) -> Result<bool> {
        self.analyzing.lock().unwrap().remove(&job.photo);
        let db = self.db();
        let updated = match details {
            Some(details) => store_details(&db, &job.photo, &details)?,
            None => db.execute(
                "UPDATE receipts SET detection = 'failed' WHERE photo = ?1",
                [&job.photo],
            )?,
        };
        Ok(updated > 0)
    }

    /// Deletes receipts of the open workspace, along with their photos.
    pub fn delete_receipts(&self, ids: &[i64]) -> Result<()> {
        let workspace = self.open_id().ok_or(Error::NoOpenWorkspace)?;
        let mut photos = Vec::new();
        {
            let mut db = self.db();
            let transaction = db.transaction()?;
            for id in ids {
                let photo: Option<String> = transaction
                    .query_row(
                        "DELETE FROM receipts WHERE id = ?1 AND workspace_id = ?2 RETURNING photo",
                        [*id, workspace],
                        |row| row.get(0),
                    )
                    .optional()?;
                photos.extend(photo);
            }
            transaction.commit()?;
        }
        self.delete_photos(photos)
    }

    /// Deletes the open workspace with its receipts and photos, which also closes it.
    pub fn delete_open(&self) -> Result<()> {
        let id = self.open_id().ok_or(Error::NoOpenWorkspace)?;
        let photos = {
            let mut db = self.db();
            let transaction = db.transaction()?;
            let photos = transaction
                .prepare("DELETE FROM receipts WHERE workspace_id = ?1 RETURNING photo")?
                .query_map([id], |row| row.get(0))?
                .collect::<rusqlite::Result<Vec<String>>>()?;
            transaction.execute("DELETE FROM workspaces WHERE id = ?1", [id])?;
            transaction.commit()?;
            photos
        };
        self.close();
        self.delete_photos(photos)
    }

    /// Deletes every workspace, receipt and photo.
    pub fn clear(&self) -> Result<()> {
        // VACUUM, because deleted rows otherwise stay readable in the file.
        self.db().execute_batch(
            "BEGIN; DELETE FROM receipts; DELETE FROM workspaces; COMMIT; VACUUM;",
        )?;
        self.close();
        match fs::remove_dir_all(&self.photos_dir) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        }
    }

    /// Tries every photo, even when one can't be deleted.
    fn delete_photos(&self, photos: Vec<String>) -> Result<()> {
        let mut result = Ok(());
        for photo in photos {
            match fs::remove_file(self.photos_dir.join(photo)) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => result = Err(e.into()),
                _ => {}
            }
        }
        result
    }
}

/// Returns how many receipts have this photo: one, or none if it was deleted.
fn store_details(db: &Connection, photo: &str, details: &Details) -> rusqlite::Result<usize> {
    db.execute(
        "UPDATE receipts SET detection = 'done', shop = ?2, product_type = ?3,
            purchased_on = CASE WHEN ?4 IS date(?4) THEN ?4 END,
            total_minor = ?5, currency = ?6
         WHERE photo = ?1",
        params![
            photo,
            details.shop,
            details.product_type,
            details.purchased_on,
            details.total.as_ref().map(|total| total.minor),
            details.total.as_ref().map(|total| &total.currency),
        ],
    )
}

/// Reads product types separated by lines or commas, with or without bullets.
fn split_product_types(text: &str) -> Vec<String> {
    let mut types = Vec::<String>::new();
    for entry in text.split(['\n', ',']) {
        let entry = entry.trim_start_matches(['-', '*', '•', ' ', '\t']).trim();
        if !entry.is_empty() && !types.iter().any(|known| known == entry) {
            types.push(entry.to_owned());
        }
    }
    types
}

fn valid_name(name: &str) -> Result<&str> {
    let name = name.trim();
    if name.is_empty() {
        return Err(Error::EmptyName);
    }
    Ok(name)
}

fn migrate(db: &mut Connection, photos_dir: &Path) -> Result<()> {
    let transaction = db.transaction()?;
    let version: i64 = transaction.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version < 1 {
        transaction.execute_batch(SCHEMA)?;
        import_earlier_photos(&transaction, photos_dir)?;
    }
    if version < 2 {
        transaction.execute_batch(
            "ALTER TABLE workspaces ADD COLUMN product_types TEXT NOT NULL DEFAULT ''",
        )?;
    }
    if version < 3 {
        transaction.execute_batch("ALTER TABLE workspaces ADD COLUMN year INTEGER")?;
        transaction.pragma_update(None, "user_version", 3)?;
    }
    Ok(transaction.commit()?)
}

/// Collects the photos sent before workspaces existed.
fn import_earlier_photos(db: &Connection, photos_dir: &Path) -> Result<()> {
    let earlier = photos::list(photos_dir)?;
    if !earlier.is_empty() {
        let id = insert_workspace(db, "Earlier photos")?;
        for photo in &earlier {
            insert_receipt(db, id, photo)?;
        }
    }
    Ok(())
}

fn insert_workspace(db: &Connection, name: &str) -> Result<i64> {
    db.execute(
        "INSERT INTO workspaces (name, created_at) VALUES (?1, ?2)",
        params![name, photos::now()?],
    )?;
    Ok(db.last_insert_rowid())
}

fn insert_receipt(db: &Connection, workspace: i64, photo: &photos::Photo) -> rusqlite::Result<i64> {
    db.execute(
        "INSERT INTO receipts (workspace_id, photo, received_at) VALUES (?1, ?2, ?3)",
        params![workspace, photo.name, photo.received_at],
    )?;
    Ok(db.last_insert_rowid())
}

fn read_receipt(
    row: &Row<'_>,
    photos_dir: &Path,
    analyzing: &HashSet<String>,
    needs_type: bool,
) -> rusqlite::Result<Receipt> {
    let photo: String = row.get(1)?;
    let shop: Option<String> = row.get(4)?;
    let product_type: Option<String> = row.get(5)?;
    let purchased_on: Option<String> = row.get(6)?;
    let minor: Option<i64> = row.get(7)?;
    let currency: Option<String> = row.get(8)?;
    let total = minor
        .zip(currency)
        .map(|(minor, currency)| Money { minor, currency });

    let found = [
        shop.is_some(),
        product_type.is_some(),
        purchased_on.is_some(),
        total.is_some(),
    ];
    let status = match row.get::<_, String>(3)?.as_str() {
        _ if analyzing.contains(&photo) => Status::Analyzing,
        "failed" => Status::Failed,
        "done" if found == [false; 4] => Status::Failed,
        "done" if found == [true; 4] || (!needs_type && found == [true, false, true, true]) => {
            Status::Complete
        }
        "done" => Status::Partial,
        _ => Status::Pending,
    };
    Ok(Receipt {
        id: row.get(0)?,
        photo: photos_dir.join(photo),
        received_at: row.get(2)?,
        status,
        shop,
        product_type,
        purchased_on,
        total,
        duplicates: Vec::new(),
    })
}

/// Links receipts that share their date and total, unless the shops differ.
fn link_duplicates(receipts: &mut [Receipt]) {
    let alike = |a: &Receipt, b: &Receipt| {
        a.purchased_on.is_some()
            && a.total.is_some()
            && a.purchased_on == b.purchased_on
            && a.total == b.total
            && match (&a.shop, &b.shop) {
                (Some(a), Some(b)) => a.to_lowercase() == b.to_lowercase(),
                _ => true,
            }
    };
    for i in 0..receipts.len() {
        for j in i + 1..receipts.len() {
            if alike(&receipts[i], &receipts[j]) {
                let (a, b) = (receipts[i].id, receipts[j].id);
                receipts[i].duplicates.push(b);
                receipts[j].duplicates.push(a);
            }
        }
    }
}

/// Describes a workspace by its receipts, which are newest first.
fn summarize(id: i64, name: String, created_at: i64, receipts: &[Receipt]) -> Summary {
    let mut totals = BTreeMap::<&str, i64>::new();
    for total in receipts.iter().filter_map(|r| r.total.as_ref()) {
        *totals.entry(&total.currency).or_default() += total.minor;
    }
    let purchases = || receipts.iter().filter_map(|r| r.purchased_on.clone());
    let incomplete = |r: &&Receipt| matches!(r.status, Status::Partial | Status::Failed);
    Summary {
        id,
        name,
        created_at,
        receipt_count: receipts.len(),
        incomplete: receipts.iter().filter(incomplete).count(),
        last_received_at: receipts.first().map(|r| r.received_at),
        first_purchase: purchases().min(),
        last_purchase: purchases().max(),
        totals: totals
            .into_iter()
            .map(|(currency, minor)| Money {
                minor,
                currency: currency.to_owned(),
            })
            .collect(),
    }
}

fn metrics(receipts: &[Receipt]) -> Metrics {
    let count = |status| receipts.iter().filter(|r| r.status == status).count();
    let mut months = BTreeMap::<(&str, &str), i64>::new();
    for receipt in receipts {
        if let (Some(date), Some(total)) = (&receipt.purchased_on, &receipt.total) {
            *months.entry((&date[..7], &total.currency)).or_default() += total.minor;
        }
    }
    Metrics {
        scanned: receipts.len(),
        partial: count(Status::Partial),
        failed: count(Status::Failed),
        months: months
            .into_iter()
            .rev()
            .map(|((month, currency), minor)| MonthTotal {
                month: month.to_owned(),
                total: Money {
                    minor,
                    currency: currency.to_owned(),
                },
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let name = photos::random_hex::<8>().unwrap();
        std::env::temp_dir().join(format!("receipts-workspaces-{name}"))
    }

    #[test]
    fn receipts_go_to_the_open_workspace() {
        let dir = temp_dir();
        let workspaces = Workspaces::load(&dir).unwrap();
        workspaces.create("First").unwrap();
        workspaces.add_receipt(b"1", "jpg").unwrap();
        workspaces.create(" Second ").unwrap();
        workspaces.add_receipt(b"2", "jpg").unwrap();
        workspaces.add_receipt(b"3", "jpg").unwrap();

        let current = workspaces.current().unwrap().unwrap();
        assert_eq!(
            (current.name.as_str(), current.receipts.len()),
            ("Second", 2)
        );
        assert!(current.receipts.iter().all(|r| r.photo.exists()));

        // Still there after a restart, with nothing open.
        drop(workspaces);
        let workspaces = Workspaces::load(&dir).unwrap();
        assert!(workspaces.current().unwrap().is_none());
        let counts: Vec<_> = workspaces
            .list()
            .unwrap()
            .into_iter()
            .map(|w| (w.name, w.receipt_count))
            .collect();
        assert_eq!(counts, [("Second".into(), 2), ("First".into(), 1)]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn nothing_is_stored_without_an_open_workspace() {
        let dir = temp_dir();
        let workspaces = Workspaces::load(&dir).unwrap();
        workspaces.create("Closed").unwrap();
        workspaces.close();
        let result = workspaces.add_receipt(b"1", "jpg");
        assert!(matches!(result, Err(Error::NoOpenWorkspace)));
        assert!(!dir.join("photos").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn deletes_chosen_receipts_and_photos_of_the_open_workspace_only() {
        let dir = temp_dir();
        let workspaces = Workspaces::load(&dir).unwrap();
        workspaces.create("Other").unwrap();
        workspaces.add_receipt(b"1", "jpg").unwrap();
        workspaces.create("Open").unwrap();
        for _ in 0..3 {
            workspaces.add_receipt(b"2", "jpg").unwrap();
        }

        // 1 belongs to the other workspace, 99 doesn't exist.
        workspaces.delete_receipts(&[1, 2, 4, 99]).unwrap();

        let left = workspaces.current().unwrap().unwrap().receipts;
        assert_eq!(left.iter().map(|r| r.id).collect::<Vec<_>>(), [3]);
        assert!(left[0].photo.exists());
        assert_eq!(fs::read_dir(dir.join("photos")).unwrap().count(), 2);
        workspaces.open(1).unwrap();
        assert_eq!(workspaces.current().unwrap().unwrap().receipts.len(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn settings_of_the_open_workspace_are_saved() {
        let dir = temp_dir();
        let workspaces = Workspaces::load(&dir).unwrap();
        workspaces.create("Old").unwrap();
        workspaces
            .update(" New ", "Food\nTravel, hotels\n", Some(2026))
            .unwrap();
        assert!(matches!(
            workspaces.update(" ", "", None),
            Err(Error::EmptyName)
        ));
        drop(workspaces);

        let workspaces = Workspaces::load(&dir).unwrap();
        let closed = workspaces.update("X", "", None);
        assert!(matches!(closed, Err(Error::NoOpenWorkspace)));
        workspaces.open(1).unwrap();
        let current = workspaces.current().unwrap().unwrap();
        assert_eq!(current.name, "New");
        assert_eq!(current.product_types, "Food\nTravel, hotels");
        assert_eq!(current.year, Some(2026));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn upgrades_a_first_version_database_without_losing_data() {
        let dir = temp_dir();
        fs::create_dir_all(&dir).unwrap();
        let db = Connection::open(dir.join("receipts.db")).unwrap();
        db.execute_batch(SCHEMA).unwrap();
        db.execute_batch(
            "INSERT INTO workspaces (name, created_at) VALUES ('Kept', 1);
             INSERT INTO receipts (workspace_id, photo, received_at) VALUES (1, 'a.jpg', 1);
             PRAGMA user_version = 1;",
        )
        .unwrap();
        drop(db);

        let workspaces = Workspaces::load(&dir).unwrap();
        workspaces.open(1).unwrap();
        let current = workspaces.current().unwrap().unwrap();
        assert_eq!((current.name.as_str(), current.receipts.len()), ("Kept", 1));
        assert_eq!((current.product_types.as_str(), current.year), ("", None));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn deleting_the_open_workspace_leaves_the_others() {
        let dir = temp_dir();
        let workspaces = Workspaces::load(&dir).unwrap();
        for name in ["Kept", "Deleted"] {
            workspaces.create(name).unwrap();
            workspaces.add_receipt(b"1", "jpg").unwrap();
            workspaces.add_receipt(b"2", "jpg").unwrap();
        }

        workspaces.delete_open().unwrap();

        assert!(!workspaces.is_open());
        let list = workspaces.list().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!((list[0].name.as_str(), list[0].receipt_count), ("Kept", 2));
        assert_eq!(fs::read_dir(dir.join("photos")).unwrap().count(), 2);
        let closed = workspaces.delete_open();
        assert!(matches!(closed, Err(Error::NoOpenWorkspace)));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn clearing_removes_everything_and_leaves_a_working_app() {
        let dir = temp_dir();
        let workspaces = Workspaces::load(&dir).unwrap();
        for name in ["SecretOne", "SecretTwo"] {
            workspaces.create(name).unwrap();
            workspaces.add_receipt(b"1", "jpg").unwrap();
        }

        workspaces.clear().unwrap();

        assert!(!workspaces.is_open());
        assert!(workspaces.list().unwrap().is_empty());
        assert!(!dir.join("photos").exists());
        let file = fs::read(dir.join("receipts.db")).unwrap();
        assert!(!file.windows(6).any(|bytes| bytes == b"Secret"));

        workspaces.clear().unwrap();
        workspaces.create("Fresh").unwrap();
        workspaces.add_receipt(b"2", "jpg").unwrap();
        assert_eq!(workspaces.current().unwrap().unwrap().receipts.len(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn analysis_results_are_stored_once_per_receipt() {
        let dir = temp_dir();
        let workspaces = Workspaces::load(&dir).unwrap();
        workspaces.create("Trip").unwrap();
        workspaces
            .update("Trip", "- Food, Travel\n\n* Food\nOffice supplies", None)
            .unwrap();
        let id = workspaces.add_receipt(b"1", "jpg").unwrap();
        let status = || workspaces.current().unwrap().unwrap().receipts[0].status;

        let job = workspaces.start_analysis(&[id, id]).unwrap().remove(0);
        assert_eq!(job.product_types, ["Food", "Travel", "Office supplies"]);
        assert_eq!(status(), Status::Analyzing);
        assert!(workspaces.start_analysis(&[id]).unwrap().is_empty());

        assert!(workspaces.finish_analysis(&job, None).unwrap());
        assert_eq!(status(), Status::Failed);

        let details = |date: &str| Details {
            shop: Some("Shop".into()),
            product_type: Some("Food".into()),
            purchased_on: Some(date.into()),
            total: Some(Money {
                minor: 420,
                currency: "EUR".into(),
            }),
        };
        let job = workspaces.start_analysis(&[id]).unwrap().remove(0);
        workspaces
            .finish_analysis(&job, Some(details("2026-02-31")))
            .unwrap();
        assert_eq!(status(), Status::Partial);
        workspaces
            .finish_analysis(&job, Some(details("2026-02-28")))
            .unwrap();
        assert_eq!(status(), Status::Complete);

        // A missing type only counts when there are types to pick from.
        let untyped = Details {
            product_type: None,
            ..details("2026-02-28")
        };
        workspaces.finish_analysis(&job, Some(untyped)).unwrap();
        assert_eq!(status(), Status::Partial);
        workspaces.update("Trip", " ", None).unwrap();
        assert_eq!(status(), Status::Complete);
        assert_eq!(workspaces.list().unwrap()[0].incomplete, 0);

        // The new receipt gets the ID of the deleted one, but not its details.
        let job = workspaces.start_analysis(&[id]).unwrap().remove(0);
        workspaces.delete_receipts(&[id]).unwrap();
        assert_eq!(workspaces.add_receipt(b"2", "jpg").unwrap(), id);
        let exists = workspaces.finish_analysis(&job, Some(details("2026-02-28")));
        assert!(!exists.unwrap());
        assert_eq!(status(), Status::Pending);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn receipts_can_be_edited_by_hand() {
        let dir = temp_dir();
        let workspaces = Workspaces::load(&dir).unwrap();
        workspaces.create("Trip").unwrap();
        let id = workspaces.add_receipt(b"1", "jpg").unwrap();
        let details = |shop: Option<&str>| Details {
            shop: shop.map(Into::into),
            product_type: None,
            purchased_on: None,
            total: None,
        };
        let receipt = || workspaces.current().unwrap().unwrap().receipts.remove(0);

        workspaces.edit_receipt(id, &details(Some("Lidl"))).unwrap();
        assert_eq!(receipt().shop.as_deref(), Some("Lidl"));
        assert_eq!(receipt().status, Status::Partial);

        workspaces.edit_receipt(id, &details(None)).unwrap();
        assert_eq!(receipt().status, Status::Failed);
        let metrics = workspaces.current().unwrap().unwrap().metrics;
        assert_eq!((metrics.partial, metrics.failed), (0, 1));

        workspaces.start_analysis(&[id]).unwrap();
        let edited = workspaces.edit_receipt(id, &details(Some("Lidl")));
        assert!(matches!(edited, Err(Error::BeingAnalyzed)));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn known_shops_are_those_of_other_receipts() {
        let dir = temp_dir();
        let workspaces = Workspaces::load(&dir).unwrap();
        workspaces.create("Other").unwrap();
        let add = |shop: &str| {
            let id = workspaces.add_receipt(b"1", "jpg").unwrap();
            let details = Details {
                shop: Some(shop.into()),
                product_type: None,
                purchased_on: None,
                total: None,
            };
            workspaces.edit_receipt(id, &details).unwrap();
            id
        };
        add("Elsewhere");
        workspaces.create("Trip").unwrap();
        add("Rewe");
        add("Lidl");
        add("Lidl");
        let ids = [add("LIDL SAGT DANKE"), add("REWE Markt")];

        let jobs = workspaces.start_analysis(&ids).unwrap();
        assert_eq!(workspaces.known_shops(&jobs[0]).unwrap(), ["Lidl", "Rewe"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn receipts_with_the_same_date_total_and_shop_may_be_duplicates() {
        let dir = temp_dir();
        let workspaces = Workspaces::load(&dir).unwrap();
        // Which receipts are marked, in the order they were added.
        let marked = |receipts: &[(Option<&str>, Option<&str>, Option<i64>)]| {
            workspaces.create("Trip").unwrap();
            for (shop, date, total) in receipts {
                let id = workspaces.add_receipt(b"1", "jpg").unwrap();
                let details = Details {
                    shop: shop.map(Into::into),
                    product_type: None,
                    purchased_on: date.map(Into::into),
                    total: total.map(|minor| Money {
                        minor,
                        currency: "EUR".into(),
                    }),
                };
                workspaces.edit_receipt(id, &details).unwrap();
            }
            let mut receipts = workspaces.current().unwrap().unwrap().receipts;
            receipts.sort_by_key(|receipt| receipt.id);
            receipts
                .iter()
                .map(|receipt| !receipt.duplicates.is_empty())
                .collect::<Vec<_>>()
        };
        let (lidl, day) = (Some("Lidl"), Some("2026-12-30"));

        let same = [
            (lidl, day, Some(420)),
            (Some("LIDL"), day, Some(420)),
            (Some("Rewe"), day, Some(420)),
            (lidl, Some("2026-12-29"), Some(420)),
            (lidl, day, Some(421)),
        ];
        assert_eq!(marked(&same), [true, true, false, false, false]);
        assert_eq!(
            marked(&[(lidl, day, Some(1)), (None, day, Some(1))]),
            [true; 2]
        );
        // Too little to go by.
        assert_eq!(marked(&[(lidl, day, None), (lidl, day, None)]), [false; 2]);
        assert_eq!(
            marked(&[(None, None, None), (None, None, None)]),
            [false; 2]
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reads_a_workspace_without_opening_it() {
        let dir = temp_dir();
        let workspaces = Workspaces::load(&dir).unwrap();
        workspaces.create("Trip").unwrap();
        workspaces.add_receipt(b"1", "jpg").unwrap();
        let id = workspaces.current().unwrap().unwrap().id;
        workspaces.close();
        let trip = workspaces.get(id).unwrap();
        assert_eq!((trip.name.as_str(), trip.receipts.len()), ("Trip", 1));
        assert!(!workspaces.is_open());
        assert!(matches!(
            workspaces.get(id + 1),
            Err(Error::UnknownWorkspace)
        ));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_blank_names_and_unknown_workspaces() {
        let dir = temp_dir();
        let workspaces = Workspaces::load(&dir).unwrap();
        assert!(matches!(workspaces.create("  "), Err(Error::EmptyName)));
        assert!(matches!(workspaces.open(7), Err(Error::UnknownWorkspace)));
        assert!(!workspaces.is_open());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn imports_earlier_photos_once() {
        let dir = temp_dir();
        photos::save(&dir.join("photos"), b"1", "jpg").unwrap();
        photos::save(&dir.join("photos"), b"2", "png").unwrap();
        for _ in 0..2 {
            let list = Workspaces::load(&dir).unwrap().list().unwrap();
            assert_eq!(list.len(), 1);
            assert_eq!(list[0].receipt_count, 2);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn metrics_count_statuses_and_add_up_months_per_currency() {
        let dir = temp_dir();
        let workspaces = Workspaces::load(&dir).unwrap();
        workspaces.create("Trip").unwrap();
        for _ in 0..7 {
            workspaces.add_receipt(b"1", "jpg").unwrap();
        }
        workspaces
            .db()
            .execute_batch(
                "UPDATE receipts SET detection = 'done', shop = 'Shop', product_type = 'Food',
                    purchased_on = '2026-11-30', total_minor = 1050, currency = 'EUR'
                 WHERE id <= 4;
                 UPDATE receipts SET purchased_on = '2026-12-01' WHERE id IN (2, 3);
                 UPDATE receipts SET currency = 'JPY' WHERE id = 3;
                 UPDATE receipts SET shop = NULL WHERE id = 4;
                 UPDATE receipts SET detection = 'done', shop = 'Shop' WHERE id = 5;
                 UPDATE receipts SET detection = 'failed' WHERE id = 6;",
            )
            .unwrap();

        let metrics = workspaces.current().unwrap().unwrap().metrics;
        assert_eq!(
            (metrics.scanned, metrics.partial, metrics.failed),
            (7, 2, 1)
        );
        let months: Vec<_> = metrics
            .months
            .iter()
            .map(|m| (m.month.as_str(), m.total.currency.as_str(), m.total.minor))
            .collect();
        assert_eq!(
            months,
            [
                ("2026-12", "JPY", 1050),
                ("2026-12", "EUR", 1050),
                ("2026-11", "EUR", 2100),
            ]
        );

        workspaces.create("Empty").unwrap();
        let list = workspaces.list().unwrap();
        let [empty, trip] = &list[..] else {
            panic!("{} workspaces", list.len())
        };
        assert_eq!((trip.receipt_count, trip.incomplete), (7, 3));
        assert_eq!(trip.first_purchase.as_deref(), Some("2026-11-30"));
        assert_eq!(trip.last_purchase.as_deref(), Some("2026-12-01"));
        assert!(trip.last_received_at.is_some());
        let totals: Vec<_> = trip
            .totals
            .iter()
            .map(|t| (t.currency.as_str(), t.minor))
            .collect();
        assert_eq!(totals, [("EUR", 3150), ("JPY", 1050)]);
        assert_eq!((empty.receipt_count, empty.last_received_at), (0, None));
        fs::remove_dir_all(dir).unwrap();
    }
}
