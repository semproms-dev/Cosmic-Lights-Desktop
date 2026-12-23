mod transfer;

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

// Serialize trash mutations and reads so an entry cannot be listed or removed
// halfway through a move/restore. Waiting happens only on blocking workers.
static TRASH_LOCK: Mutex<()> = Mutex::new(());

async fn run_trash_worker<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    run_trash_worker_with_wait(move |_| work()).await
}

async fn run_trash_worker_with_wait<T: Send + 'static>(
    work: impl FnOnce(f64) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let waiting = Instant::now();
        let _guard = TRASH_LOCK
            .lock()
            .map_err(|error| format!("Trash worker lock failed: {error}"))?;
        work(waiting.elapsed().as_secs_f64() * 1000.0)
    })
    .await
    .map_err(|error| format!("Trash worker failed: {error}"))?
}

static NEXT_ENTRY_ID: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Deserialize, Serialize)]
struct TrashEntryManifest {
    version: u8,
    #[serde(default)]
    state: EntryState,
    id: String,
    original_path: String,
    original_name: String,
    deleted_at_unix_ms: u128,
    has_sidecar: bool,
    rating: Option<u8>,
    #[serde(default)]
    tags: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntrySummary {
    id: String,
    original_path: String,
    original_name: String,
    deleted_at_unix_ms: u128,
    rating: Option<u8>,
    tags: Vec<String>,
    stored_path: String,
    recovery_required: bool,
}

impl TrashEntrySummary {
    fn new(entry: TrashEntryManifest, entry_dir: &Path) -> Self {
        Self {
            recovery_required: entry.state != EntryState::Committed,
            stored_path: entry_dir
                .join(&entry.original_name)
                .to_string_lossy()
                .into_owned(),
            id: entry.id,
            original_path: entry.original_path,
            original_name: entry.original_name,
            deleted_at_unix_ms: entry.deleted_at_unix_ms,
            rating: entry.rating,
            tags: entry.tags,
        }
    }
}

fn entries_directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|path| path.join("trash").join("entries"))
        .map_err(|error| format!("Could not find the app data folder: {error}"))
}

fn entry_directory_from(entries_dir: &Path, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || !id.bytes().all(|byte| byte.is_ascii_digit() || byte == b'-') {
        return Err("Invalid trash entry identifier".to_string());
    }
    Ok(entries_dir.join(id))
}

fn entry_directory(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    entry_directory_from(&entries_directory(app)?, id)
}

fn read_manifest(path: &Path, expected_id: Option<&str>) -> Result<TrashEntryManifest, String> {
    let raw = fs::read(path.join("entry.json"))
        .map_err(|error| format!("Could not read the trash entry: {error}"))?;
    let manifest: TrashEntryManifest = serde_json::from_slice(&raw)
        .map_err(|error| format!("The trash entry is invalid: {error}"))?;
    if manifest.version != 1 || expected_id.is_some_and(|id| id != manifest.id) {
        return Err("The trash entry has an unsupported format".to_string());
    }
    Ok(manifest)
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum EntryState {
    #[default]
    Committed,
    Moving,
    Restoring,
    Restored,
    RecoveryRequired,
}

fn write_entry_manifest(
    entry_dir: &Path,
    manifest: &TrashEntryManifest,
    metrics: &IoMetrics,
    initial: bool,
) -> Result<(), String> {
    use std::io::Write;
    let target = entry_dir.join("entry.json");
    let path = if initial {
        target.clone()
    } else {
        entry_dir.join("entry.json.next")
    };
    let bytes = serde_json::to_vec_pretty(manifest).map_err(|error| error.to_string())?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|error| {
            format!(
                "Could not prepare trash journal {}: {error}",
                path.display()
            )
        })?;
    let saved = file
        .write_all(&bytes)
        .and_then(|_| metrics.sync(|| file.sync_all()));
    drop(file);
    if let Err(error) = saved {
        let _ = fs::remove_file(&path);
        return Err(format!("Could not persist trash journal: {error}"));
    }
    if !initial {
        // Only replaces this entry's internal journal, never a photo or sidecar.
        if let Err(error) = fs::rename(&path, &target) {
            let _ = fs::remove_file(&path);
            return Err(format!("Could not commit trash journal: {error}"));
        }
    }
    transfer::sync_directory(entry_dir, metrics).map_err(|error| error.to_string())?;
    if initial {
        transfer::sync_directory(entry_dir.parent().unwrap(), metrics)
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Cleanup only metadata after a verified rollback/restore. Never recursively
/// delete a directory that might hold the last remaining photo or sidecar.
fn remove_metadata_directory(entry_dir: &Path, metrics: &IoMetrics) -> Result<(), String> {
    let entries = fs::read_dir(entry_dir).map_err(|error| error.to_string())?;
    let mut paths = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        let name = entry.file_name();
        if (name != "entry.json" && name != "entry.json.next")
            || !entry
                .file_type()
                .map_err(|error| error.to_string())?
                .is_file()
        {
            return Err(format!(
                "Files requiring recovery remain in {}",
                entry_dir.display()
            ));
        }
        paths.push(entry.path());
    }
    for path in paths {
        fs::remove_file(path).map_err(|error| error.to_string())?;
    }
    fs::remove_dir(entry_dir).map_err(|error| error.to_string())?;
    transfer::sync_directory(entry_dir.parent().unwrap(), metrics)
        .map_err(|error| error.to_string())
}

fn record_recovery(entry_dir: &Path, manifest: &TrashEntryManifest, metrics: &IoMetrics) {
    let mut pending = manifest.clone();
    pending.state = EntryState::RecoveryRequired;
    let _ = write_entry_manifest(entry_dir, &pending, metrics, false);
}

fn move_photo_files(
    entry_dir: &Path,
    manifest: &TrashEntryManifest,
    metrics: &IoMetrics,
) -> Result<(), MoveFailure> {
    let mut pending = manifest.clone();
    pending.state = EntryState::Moving;
    if let Err(error) = write_entry_manifest(entry_dir, &pending, metrics, true) {
        return Err(cleanup_move_failure(entry_dir, error));
    }
    let source = PathBuf::from(&manifest.original_path);
    let settings = PathBuf::from(format!("{}.cosmiclights", source.display()));
    let destination = entry_dir.join(&manifest.original_name);
    let destination_settings = entry_dir.join(format!("{}.cosmiclights", manifest.original_name));
    let sidecar = manifest
        .has_sidecar
        .then_some((settings.as_path(), destination_settings.as_path()));
    let result = transfer::transfer_pair((&source, &destination), sidecar, metrics, || {
        write_entry_manifest(entry_dir, manifest, metrics, false)
    });
    match result {
        Ok(()) => Ok(()),
        Err(error) if error.needs_recovery => {
            record_recovery(entry_dir, &pending, metrics);
            Err(MoveFailure {
                message: format!(
                    "{}; files and journal retained at {}",
                    error.message,
                    entry_dir.display()
                ),
                needs_recovery: true,
            })
        }
        Err(error) => {
            let failure = cleanup_move_failure(entry_dir, error.message);
            if failure.needs_recovery {
                record_recovery(entry_dir, &pending, metrics);
            }
            Err(failure)
        }
    }
}

const TRASH_BATCH_CONCURRENCY: usize = 2;

#[derive(Default)]
struct IoMetrics {
    copy_ns: AtomicU64,
    sync_ns: AtomicU64,
    copied_bytes: AtomicU64,
    copy_calls: AtomicU64,
    sync_calls: AtomicU64,
    copy_errors: AtomicU64,
    sync_errors: AtomicU64,
    rename_ns: AtomicU64,
    rename_calls: AtomicU64,
    renamed_files: AtomicU64,
    cross_device_fallbacks: AtomicU64,
}

impl IoMetrics {
    fn rename(&self, work: impl FnOnce() -> std::io::Result<()>) -> std::io::Result<()> {
        let started = Instant::now();
        let result = work();
        self.rename_ns
            .fetch_add(started.elapsed().as_nanos() as u64, Ordering::Relaxed);
        self.rename_calls.fetch_add(1, Ordering::Relaxed);
        match &result {
            Ok(()) => {
                self.renamed_files.fetch_add(1, Ordering::Relaxed);
            }
            Err(error) if error.kind() == std::io::ErrorKind::CrossesDevices => {
                self.cross_device_fallbacks.fetch_add(1, Ordering::Relaxed);
            }
            _ => {}
        }
        result
    }

    fn copy(&self, work: impl FnOnce() -> std::io::Result<u64>) -> std::io::Result<u64> {
        let started = Instant::now();
        let result = work();
        self.copy_ns
            .fetch_add(started.elapsed().as_nanos() as u64, Ordering::Relaxed);
        self.copy_calls.fetch_add(1, Ordering::Relaxed);
        match &result {
            Ok(bytes) => {
                self.copied_bytes.fetch_add(*bytes, Ordering::Relaxed);
            }
            Err(_) => {
                self.copy_errors.fetch_add(1, Ordering::Relaxed);
            }
        }
        result
    }

    fn sync(&self, work: impl FnOnce() -> std::io::Result<()>) -> std::io::Result<()> {
        let started = Instant::now();
        let result = work();
        self.sync_ns
            .fetch_add(started.elapsed().as_nanos() as u64, Ordering::Relaxed);
        self.sync_calls.fetch_add(1, Ordering::Relaxed);
        if result.is_err() {
            self.sync_errors.fetch_add(1, Ordering::Relaxed);
        }
        result
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashBatchMetrics {
    workers_requested: usize,
    workers_used: usize,
    total_items: usize,
    succeeded: usize,
    failed: usize,
    needs_recovery: usize,
    elapsed_ms: f64,
    lock_wait_ms: f64,
    preparation_ms: f64,
    processing_ms: f64,
    // These are sums across workers and can exceed elapsed_ms.
    copy_ms: f64,
    sync_ms: f64,
    copied_bytes: u64,
    copy_calls: u64,
    sync_calls: u64,
    copy_errors: u64,
    sync_errors: u64,
    rename_ms: f64,
    rename_calls: u64,
    renamed_files: u64,
    cross_device_fallbacks: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashBatchReport<R> {
    results: Vec<R>,
    metrics: TrashBatchMetrics,
}

fn batch_report<R>(
    results: Vec<R>,
    workers: usize,
    started: Instant,
    lock_wait_ms: f64,
    preparation_ms: f64,
    processing_ms: f64,
    io: &IoMetrics,
    outcome: impl Fn(&R) -> BatchOutcome,
) -> TrashBatchReport<R> {
    let mut metrics = TrashBatchMetrics {
        workers_requested: workers,
        workers_used: workers.min(results.len()),
        total_items: results.len(),
        succeeded: 0,
        failed: 0,
        needs_recovery: 0,
        elapsed_ms: started.elapsed().as_secs_f64() * 1000.0,
        lock_wait_ms,
        preparation_ms,
        processing_ms,
        copy_ms: io.copy_ns.load(Ordering::Relaxed) as f64 / 1_000_000.0,
        sync_ms: io.sync_ns.load(Ordering::Relaxed) as f64 / 1_000_000.0,
        copied_bytes: io.copied_bytes.load(Ordering::Relaxed),
        copy_calls: io.copy_calls.load(Ordering::Relaxed),
        sync_calls: io.sync_calls.load(Ordering::Relaxed),
        copy_errors: io.copy_errors.load(Ordering::Relaxed),
        sync_errors: io.sync_errors.load(Ordering::Relaxed),
        rename_ms: io.rename_ns.load(Ordering::Relaxed) as f64 / 1_000_000.0,
        rename_calls: io.rename_calls.load(Ordering::Relaxed),
        renamed_files: io.renamed_files.load(Ordering::Relaxed),
        cross_device_fallbacks: io.cross_device_fallbacks.load(Ordering::Relaxed),
    };
    for result in &results {
        match outcome(result) {
            BatchOutcome::Succeeded => metrics.succeeded += 1,
            BatchOutcome::Failed => metrics.failed += 1,
            BatchOutcome::NeedsRecovery => metrics.needs_recovery += 1,
        }
    }
    TrashBatchReport { results, metrics }
}

fn batch_workers(workers: Option<usize>) -> Result<usize, String> {
    let workers = workers.unwrap_or(TRASH_BATCH_CONCURRENCY);
    if matches!(workers, 1 | 2 | 4 | 8) {
        Ok(workers)
    } else {
        Err("Trash workers must be 1, 2, 4 or 8".to_string())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveTrashItem {
    photo_path: String,
    rating: Option<u8>,
    tags: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum MoveTrashResult {
    Succeeded {
        #[serde(rename = "photoPath")]
        photo_path: String,
    },
    Failed {
        #[serde(rename = "photoPath")]
        photo_path: String,
        message: String,
    },
    NeedsRecovery {
        #[serde(rename = "photoPath")]
        photo_path: String,
        message: String,
    },
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashBatchProgress {
    completed: usize,
    total: usize,
    succeeded: usize,
    failed: usize,
    needs_recovery: usize,
}

struct MoveFailure {
    message: String,
    needs_recovery: bool,
}

impl From<String> for MoveFailure {
    fn from(message: String) -> Self {
        Self {
            message,
            needs_recovery: false,
        }
    }
}

fn cleanup_move_failure(entry_dir: &Path, message: String) -> MoveFailure {
    match remove_metadata_directory(entry_dir, &IoMetrics::default()) {
        Ok(()) => message.into(),
        Err(error) => MoveFailure {
            message: format!(
                "{message}; could not clean {}: {error}",
                entry_dir.display()
            ),
            needs_recovery: true,
        },
    }
}

// Validate duplicate canonical targets before any worker changes the filesystem.
fn validate_move_targets(items: &[MoveTrashItem]) -> Result<(), String> {
    let mut paths = std::collections::HashSet::new();
    for item in items {
        let path = PathBuf::from(&item.photo_path);
        let key = path.canonicalize().unwrap_or(path);
        if !paths.insert(key) {
            return Err("The trash batch contains duplicate photo paths".to_string());
        }
    }
    Ok(())
}

// Only the coordinator holds TRASH_LOCK. Workers must call private helpers
// directly, never run_trash_worker, or they would deadlock with the coordinator.
enum BatchOutcome {
    Succeeded,
    Failed,
    NeedsRecovery,
}

fn run_move_batch(
    items: &[MoveTrashItem],
    concurrency: usize,
    process: impl Fn(&MoveTrashItem) -> MoveTrashResult + Sync,
    report: impl FnMut(TrashBatchProgress),
) -> Vec<MoveTrashResult> {
    run_bounded_batch(
        items,
        concurrency,
        process,
        |item| MoveTrashResult::NeedsRecovery {
            photo_path: item.photo_path.clone(),
            message:
                "Trash worker panicked; inspect this photo and its trash entry before retrying"
                    .to_string(),
        },
        |result| match result {
            MoveTrashResult::Succeeded { .. } => BatchOutcome::Succeeded,
            MoveTrashResult::Failed { .. } => BatchOutcome::Failed,
            MoveTrashResult::NeedsRecovery { .. } => BatchOutcome::NeedsRecovery,
        },
        report,
    )
}

fn run_bounded_batch<I: Sync, R: Send>(
    items: &[I],
    concurrency: usize,
    process: impl Fn(&I) -> R + Sync,
    panic_result: impl Fn(&I) -> R + Sync,
    outcome: impl Fn(&R) -> BatchOutcome,
    mut report: impl FnMut(TrashBatchProgress),
) -> Vec<R> {
    use std::sync::{atomic::AtomicUsize, mpsc};
    use std::time::{Duration, Instant};
    let next = AtomicUsize::new(0);
    let mut progress = TrashBatchProgress {
        total: items.len(),
        ..Default::default()
    };
    report(progress.clone());
    let mut last_report = Instant::now();
    let mut results = Vec::with_capacity(items.len());
    std::thread::scope(|scope| {
        let (sender, receiver) = mpsc::channel();
        for _ in 0..concurrency.max(1).min(items.len()) {
            let sender = sender.clone();
            let next = &next;
            let process = &process;
            let panic_result = &panic_result;
            scope.spawn(move || {
                loop {
                    let index = next.fetch_add(1, Ordering::Relaxed);
                    let Some(item) = items.get(index) else { break };
                    let result =
                        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| process(item)))
                            .unwrap_or_else(|_| panic_result(item));
                    if sender.send((index, result)).is_err() {
                        break;
                    }
                }
            });
        }
        drop(sender);
        for (index, result) in receiver {
            progress.completed += 1;
            match outcome(&result) {
                BatchOutcome::Succeeded => progress.succeeded += 1,
                BatchOutcome::Failed => progress.failed += 1,
                BatchOutcome::NeedsRecovery => progress.needs_recovery += 1,
            }
            results.push((index, result));
            if progress.completed == progress.total
                || last_report.elapsed() >= Duration::from_millis(100)
            {
                report(progress.clone());
                last_report = Instant::now();
            }
        }
    });
    results.sort_by_key(|(index, _)| *index);
    results.into_iter().map(|(_, result)| result).collect()
}

#[tauri::command]
pub async fn move_photos_to_trash(
    app: AppHandle,
    folder_path: String,
    items: Vec<MoveTrashItem>,
    on_progress: tauri::ipc::Channel<TrashBatchProgress>,
    workers: Option<usize>,
) -> Result<TrashBatchReport<MoveTrashResult>, String> {
    let workers = batch_workers(workers)?;
    let started = Instant::now();
    run_trash_worker_with_wait(move |lock_wait_ms| {
        let preparation = Instant::now();
        let io = IoMetrics::default();
        validate_move_targets(&items)?;
        let preparation_ms = preparation.elapsed().as_secs_f64() * 1000.0;
        let processing = Instant::now();
        let results = run_move_batch(
            &items,
            workers,
            |item| match move_photo_to_trash_blocking(
                app.clone(),
                item.photo_path.clone(),
                folder_path.clone(),
                item.rating,
                item.tags.clone(),
                &io,
            ) {
                Ok(()) => MoveTrashResult::Succeeded {
                    photo_path: item.photo_path.clone(),
                },
                Err(error) if error.needs_recovery => MoveTrashResult::NeedsRecovery {
                    photo_path: item.photo_path.clone(),
                    message: error.message,
                },
                Err(error) => MoveTrashResult::Failed {
                    photo_path: item.photo_path.clone(),
                    message: error.message,
                },
            },
            |progress| {
                // A disconnected UI must not interrupt a file operation halfway through.
                let _ = on_progress.send(progress);
            },
        );
        let processing_ms = processing.elapsed().as_secs_f64() * 1000.0;
        Ok(batch_report(
            results,
            workers,
            started,
            lock_wait_ms,
            preparation_ms,
            processing_ms,
            &io,
            |result| match result {
                MoveTrashResult::Succeeded { .. } => BatchOutcome::Succeeded,
                MoveTrashResult::Failed { .. } => BatchOutcome::Failed,
                MoveTrashResult::NeedsRecovery { .. } => BatchOutcome::NeedsRecovery,
            },
        ))
    })
    .await
}

#[tauri::command]
pub async fn move_photo_to_trash(
    app: AppHandle,
    photo_path: String,
    folder_path: String,
    rating: Option<u8>,
    tags: Vec<String>,
) -> Result<(), String> {
    run_trash_worker(move || {
        move_photo_to_trash_blocking(
            app,
            photo_path,
            folder_path,
            rating,
            tags,
            &IoMetrics::default(),
        )
        .map_err(|error| error.message)
    })
    .await
}

fn move_photo_to_trash_blocking(
    app: AppHandle,
    photo_path: String,
    folder_path: String,
    rating: Option<u8>,
    tags: Vec<String>,
    metrics: &IoMetrics,
) -> Result<(), MoveFailure> {
    if rating.is_some_and(|value| !(1..=5).contains(&value)) {
        return Err(("Photo rating must be between 1 and 5".to_string()).into());
    }

    // We should check that the item we send to the trash is not empty or lower than 256B on disk
    if tags
        .iter()
        .any(|tag| tag.trim().is_empty() || tag.len() > 256)
    {
        return Err(("Photo tags must be non-empty and at most 256 bytes".to_string()).into());
    }

    let canonical_folder = PathBuf::from(&folder_path)
        .canonicalize()
        .map_err(|error| format!("Could not open the photo folder: {error}"))?;
    let canonical_photo = PathBuf::from(&photo_path)
        .canonicalize()
        .map_err(|error| format!("Could not find the photo: {error}"))?;

    if canonical_photo.parent() != Some(canonical_folder.as_path()) {
        return Err(("The photo is not directly inside the open folder".to_string()).into());
    }
    if !app.fs_scope().is_allowed(&canonical_photo) {
        return Err(("The photo is outside the granted filesystem scope".to_string()).into());
    }
    if !fs::metadata(&canonical_photo)
        .map_err(|error| format!("Could not inspect the photo: {error}"))?
        .is_file()
    {
        return Err(("The selected path is not a file".to_string()).into());
    }

    let original_name = canonical_photo
        .file_name()
        .ok_or_else(|| "The photo has no file name".to_string())?
        .to_string_lossy()
        .into_owned();
    let source_sidecar = PathBuf::from(format!("{}.cosmiclights", canonical_photo.display()));
    let has_sidecar = source_sidecar.is_file();
    if has_sidecar && !app.fs_scope().is_allowed(&source_sidecar) {
        return Err(
            ("The photo settings file is outside the granted filesystem scope".to_string()).into(),
        );
    }

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Could not find the app data folder: {error}"))?;
    let entries_dir = app_data.join("trash").join("entries");
    fs::create_dir_all(&entries_dir)
        .map_err(|error| format!("Could not create the CosmicLights trash: {error}"))?;

    let deleted_at_unix_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("System clock is before the Unix epoch: {error}"))?
        .as_millis();
    let (entry_id, entry_dir) = loop {
        let sequence = NEXT_ENTRY_ID.fetch_add(1, Ordering::Relaxed);
        let id = format!("{deleted_at_unix_ms}-{sequence}");
        let path = entries_dir.join(&id);
        match fs::create_dir(&path) {
            Ok(()) => break (id, path),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err((format!("Could not prepare a trash entry: {error}")).into()),
        }
    };

    let manifest = TrashEntryManifest {
        version: 1,
        state: EntryState::Committed,
        id: entry_id,
        original_path: canonical_photo.to_string_lossy().into_owned(),
        original_name,
        deleted_at_unix_ms,
        has_sidecar,
        rating,
        tags,
    };
    move_photo_files(&entry_dir, &manifest, metrics)
}

#[tauri::command]
pub async fn list_trash_entries(app: AppHandle) -> Result<Vec<TrashEntrySummary>, String> {
    run_trash_worker(move || list_trash_entries_blocking(app)).await
}

fn list_trash_entries_blocking(app: AppHandle) -> Result<Vec<TrashEntrySummary>, String> {
    let entries_dir = entries_directory(&app)?;
    if !entries_dir.exists() {
        return Ok(Vec::new());
    }
    let entries = fs::read_dir(&entries_dir)
        .map_err(|error| format!("Could not list the CosmicLights trash: {error}"))?;
    let mut summaries: Vec<TrashEntrySummary> = Vec::new();
    for item in entries {
        let item =
            item.map_err(|error| format!("Could not read the CosmicLights trash: {error}"))?;
        if !item
            .file_type()
            .map_err(|error| format!("Could not inspect a trash entry: {error}"))?
            .is_dir()
        {
            continue;
        }
        if let Ok(manifest) = read_manifest(&item.path(), item.file_name().to_str()) {
            let entry_dir = item.path();
            if app.fs_scope().allow_directory(&entry_dir, false).is_ok() {
                summaries.push(TrashEntrySummary::new(manifest, &entry_dir));
            }
        }
    }
    summaries.sort_by(|a, b| b.deleted_at_unix_ms.cmp(&a.deleted_at_unix_ms));
    Ok(summaries)
}

#[tauri::command]
pub async fn count_trash_entries(app: AppHandle) -> Result<usize, String> {
    run_trash_worker(move || count_trash_entries_blocking(app)).await
}

fn count_trash_entries_blocking(app: AppHandle) -> Result<usize, String> {
    let entries_dir = entries_directory(&app)?;
    if !entries_dir.exists() {
        return Ok(0);
    }
    let entries = fs::read_dir(&entries_dir)
        .map_err(|error| format!("Could not list the CosmicLights trash: {error}"))?;
    let mut count = 0;
    for item in entries {
        let item =
            item.map_err(|error| format!("Could not read the CosmicLights trash: {error}"))?;
        if !item
            .file_type()
            .map_err(|error| format!("Could not inspect a trash entry: {error}"))?
            .is_dir()
        {
            continue;
        }
        if read_manifest(&item.path(), item.file_name().to_str()).is_ok() {
            count += 1;
        }
    }
    Ok(count)
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum RestoreTrashResult {
    Succeeded {
        id: String,
        entry: TrashEntrySummary,
    },
    Failed {
        id: String,
        message: String,
    },
    NeedsRecovery {
        id: String,
        message: String,
        #[serde(rename = "restoredEntry")]
        restored_entry: Option<TrashEntrySummary>,
    },
}

struct PreparedRestore {
    entry_dir: PathBuf,
    manifest: TrashEntryManifest,
    destination_photo: PathBuf,
    destination_sidecar: PathBuf,
}

struct RestoreWork {
    id: String,
    prepared: Result<PreparedRestore, String>,
}

struct RestoreFailure {
    message: String,
    needs_recovery: bool,
    restored_entry: Option<TrashEntrySummary>,
}

impl From<String> for RestoreFailure {
    fn from(message: String) -> Self {
        Self {
            message,
            needs_recovery: false,
            restored_entry: None,
        }
    }
}

fn prepare_restore_entry(entries_dir: &Path, id: &str) -> Result<PreparedRestore, String> {
    let entry_dir = entry_directory_from(entries_dir, id)?;
    let manifest = read_manifest(&entry_dir, Some(id))?;
    if manifest.state != EntryState::Committed {
        return Err(format!(
            "This entry has an interrupted operation. Inspect {} and the original folder before recovery; files will not be overwritten or deleted.",
            entry_dir.display()
        ));
    }
    // Never use a malformed manifest name as a path outside the entry directory.
    let name = Path::new(&manifest.original_name);
    if name.components().count() != 1
        || !matches!(
            name.components().next(),
            Some(std::path::Component::Normal(_))
        )
    {
        return Err("The trash entry has an invalid photo name".to_string());
    }
    let original_path = PathBuf::from(&manifest.original_path);
    if original_path.file_name() != name.file_name() {
        return Err("The trash entry has inconsistent original paths".to_string());
    }
    let original_parent = original_path
        .parent()
        .ok_or_else(|| "The original photo folder is invalid".to_string())?
        .canonicalize()
        .map_err(|error| format!("The original photo folder is unavailable: {error}"))?;
    let destination_photo = original_parent.join(&manifest.original_name);
    let destination_sidecar =
        PathBuf::from(format!("{}.cosmiclights", destination_photo.display()));
    Ok(PreparedRestore {
        entry_dir,
        manifest,
        destination_photo,
        destination_sidecar,
    })
}

fn prepare_restore_batch(entries_dir: &Path, ids: Vec<String>) -> Result<Vec<RestoreWork>, String> {
    let mut seen_ids = std::collections::HashSet::new();
    let mut destinations = std::collections::HashMap::<PathBuf, usize>::new();
    let mut work = Vec::with_capacity(ids.len());
    for id in ids {
        if !seen_ids.insert(id.clone()) {
            return Err("The restore batch contains duplicate entry identifiers".to_string());
        }
        let prepared = prepare_restore_entry(entries_dir, &id);
        if let Ok(entry) = &prepared {
            for path in std::iter::once(&entry.destination_photo).chain(
                entry
                    .manifest
                    .has_sidecar
                    .then_some(&entry.destination_sidecar),
            ) {
                *destinations.entry(path.clone()).or_default() += 1;
            }
        }
        work.push(RestoreWork { id, prepared });
    }
    // Reject every participant in a conflict, rather than picking an arbitrary
    // version or aborting unrelated restores. Keep both versions in the trash.
    for item in &mut work {
        let conflict = item.prepared.as_ref().is_ok_and(|entry| {
            std::iter::once(&entry.destination_photo)
                .chain(
                    entry
                        .manifest
                        .has_sidecar
                        .then_some(&entry.destination_sidecar),
                )
                .any(|path| destinations.get(path).copied().unwrap_or(0) > 1)
        });
        if conflict {
            item.prepared = Err("Multiple trash entries have the same photo or settings destination. Restore these entries individually to choose which version to keep.".to_string());
        }
    }
    Ok(work)
}

fn restore_prepared_files(
    prepared: &PreparedRestore,
    metrics: &IoMetrics,
) -> Result<TrashEntrySummary, RestoreFailure> {
    let manifest = &prepared.manifest;
    if prepared
        .destination_photo
        .try_exists()
        .map_err(|error| error.to_string())?
        || (manifest.has_sidecar
            && prepared
                .destination_sidecar
                .try_exists()
                .map_err(|error| error.to_string())?)
    {
        return Err(
            "A photo or settings file already exists at the restore destination"
                .to_string()
                .into(),
        );
    }
    let mut pending = manifest.clone();
    pending.state = EntryState::Restoring;
    if let Err(message) = write_entry_manifest(&prepared.entry_dir, &pending, metrics, false) {
        return Err(RestoreFailure {
            message,
            needs_recovery: true,
            restored_entry: None,
        });
    }
    let source = prepared.entry_dir.join(&manifest.original_name);
    let settings = prepared
        .entry_dir
        .join(format!("{}.cosmiclights", manifest.original_name));
    let sidecar = manifest
        .has_sidecar
        .then_some((settings.as_path(), prepared.destination_sidecar.as_path()));
    let result = transfer::transfer_pair(
        (&source, &prepared.destination_photo),
        sidecar,
        metrics,
        || {
            let mut completed = manifest.clone();
            completed.state = EntryState::Restored;
            write_entry_manifest(&prepared.entry_dir, &completed, metrics, false)
        },
    );
    if let Err(mut failure) = result {
        if !failure.needs_recovery {
            if let Err(error) = write_entry_manifest(&prepared.entry_dir, manifest, metrics, false)
            {
                failure.needs_recovery = true;
                failure
                    .message
                    .push_str(&format!("; could not reset trash journal: {error}"));
            }
        }
        if failure.needs_recovery {
            record_recovery(&prepared.entry_dir, &pending, metrics);
        }
        return Err(RestoreFailure {
            message: failure.message,
            needs_recovery: failure.needs_recovery,
            restored_entry: None,
        });
    }
    let summary = TrashEntrySummary::new(manifest.clone(), &prepared.entry_dir);
    if let Err(error) = remove_metadata_directory(&prepared.entry_dir, metrics) {
        return Err(RestoreFailure {
            message: format!(
                "The photo was restored, but its trash journal could not be cleared: {error}"
            ),
            needs_recovery: true,
            restored_entry: Some(summary),
        });
    }
    Ok(summary)
}

fn restore_prepared(
    app: &AppHandle,
    prepared: &PreparedRestore,
    metrics: &IoMetrics,
) -> Result<TrashEntrySummary, RestoreFailure> {
    let original_parent = prepared.destination_photo.parent().unwrap();
    app.fs_scope()
        .allow_directory(original_parent, false)
        .map_err(|error| format!("Could not grant access to the original folder: {error}"))?;
    app.asset_protocol_scope()
        .allow_directory(original_parent, false)
        .map_err(|error| format!("Could not restore access to the original folder: {error}"))?;
    restore_prepared_files(prepared, metrics)
}

fn run_restore_batch(
    work: &[RestoreWork],
    concurrency: usize,
    process: impl Fn(&RestoreWork) -> RestoreTrashResult + Sync,
    report: impl FnMut(TrashBatchProgress),
) -> Vec<RestoreTrashResult> {
    run_bounded_batch(
        work,
        concurrency,
        process,
        |item| RestoreTrashResult::NeedsRecovery {
            id: item.id.clone(),
            message:
                "Restore worker panicked; inspect the original folder and trash before retrying"
                    .to_string(),
            restored_entry: None,
        },
        |result| match result {
            RestoreTrashResult::Succeeded { .. } => BatchOutcome::Succeeded,
            RestoreTrashResult::Failed { .. } => BatchOutcome::Failed,
            RestoreTrashResult::NeedsRecovery { .. } => BatchOutcome::NeedsRecovery,
        },
        report,
    )
}

#[tauri::command]
pub async fn restore_photos_from_trash(
    app: AppHandle,
    entry_ids: Option<Vec<String>>,
    on_progress: tauri::ipc::Channel<TrashBatchProgress>,
    workers: Option<usize>,
) -> Result<TrashBatchReport<RestoreTrashResult>, String> {
    let workers = batch_workers(workers)?;
    let started = Instant::now();
    run_trash_worker_with_wait(move |lock_wait_ms| {
        let preparation = Instant::now();
        let io = IoMetrics::default();
        // None means restore all: take the snapshot under the same batch lock.
        let ids = match entry_ids {
            Some(ids) => ids,
            None => list_trash_entries_blocking(app.clone())?
                .into_iter()
                .map(|entry| entry.id)
                .collect(),
        };
        let work = prepare_restore_batch(&entries_directory(&app)?, ids)?;
        let preparation_ms = preparation.elapsed().as_secs_f64() * 1000.0;
        let processing = Instant::now();
        let results = run_restore_batch(
            &work,
            workers,
            |item| match &item.prepared {
                Err(message) => RestoreTrashResult::Failed {
                    id: item.id.clone(),
                    message: message.clone(),
                },
                Ok(prepared) => match restore_prepared(&app, prepared, &io) {
                    Ok(entry) => RestoreTrashResult::Succeeded {
                        id: item.id.clone(),
                        entry,
                    },
                    Err(failure) if failure.needs_recovery => RestoreTrashResult::NeedsRecovery {
                        id: item.id.clone(),
                        message: failure.message,
                        restored_entry: failure.restored_entry,
                    },
                    Err(failure) => RestoreTrashResult::Failed {
                        id: item.id.clone(),
                        message: failure.message,
                    },
                },
            },
            |progress| {
                let _ = on_progress.send(progress);
            },
        );
        let processing_ms = processing.elapsed().as_secs_f64() * 1000.0;
        Ok(batch_report(
            results,
            workers,
            started,
            lock_wait_ms,
            preparation_ms,
            processing_ms,
            &io,
            |result| match result {
                RestoreTrashResult::Succeeded { .. } => BatchOutcome::Succeeded,
                RestoreTrashResult::Failed { .. } => BatchOutcome::Failed,
                RestoreTrashResult::NeedsRecovery { .. } => BatchOutcome::NeedsRecovery,
            },
        ))
    })
    .await
}

#[tauri::command]
pub async fn restore_photo_from_trash(
    app: AppHandle,
    id: String,
) -> Result<TrashEntrySummary, String> {
    run_trash_worker(move || {
        let prepared = prepare_restore_entry(&entries_directory(&app)?, &id)?;
        restore_prepared(&app, &prepared, &IoMetrics::default()).map_err(|failure| failure.message)
    })
    .await
}

#[tauri::command]
pub async fn delete_trash_entry(app: AppHandle, id: String) -> Result<(), String> {
    run_trash_worker(move || delete_trash_entry_blocking(app, id)).await
}

fn delete_trash_entry_blocking(app: AppHandle, id: String) -> Result<(), String> {
    let entry_dir = entry_directory(&app, &id)?;
    if read_manifest(&entry_dir, Some(&id))?.state != EntryState::Committed {
        return Err("This entry needs recovery before it can be deleted".to_string());
    }
    fs::remove_dir_all(&entry_dir)
        .map_err(|error| format!("Could not permanently delete this trash entry: {error}"))
}

#[tauri::command]
pub async fn empty_trash(app: AppHandle) -> Result<(), String> {
    run_trash_worker(move || empty_trash_blocking(app)).await
}

fn empty_trash_blocking(app: AppHandle) -> Result<(), String> {
    let entries_dir = entries_directory(&app)?;
    if !entries_dir.exists() {
        return Ok(());
    }
    let entries = fs::read_dir(&entries_dir)
        .map_err(|error| format!("Could not list the CosmicLights trash: {error}"))?;
    let mut safe_entries = Vec::new();
    for item in entries {
        let item =
            item.map_err(|error| format!("Could not read the CosmicLights trash: {error}"))?;
        if !item
            .file_type()
            .map_err(|error| format!("Could not inspect a trash entry: {error}"))?
            .is_dir()
        {
            continue;
        }
        let item_path = item.path();
        if let Ok(manifest) = read_manifest(&item_path, item.file_name().to_str()) {
            if manifest.state != EntryState::Committed {
                return Err(
                    "An interrupted entry needs recovery before the trash can be emptied"
                        .to_string(),
                );
            }
            safe_entries.push(item_path);
        }
    }
    for path in safe_entries {
        fs::remove_dir_all(path)
            .map_err(|error| format!("Could not permanently delete the trash contents: {error}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    pub(super) fn temp_dir() -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "cosmiclights-test-{}-{}",
            std::process::id(),
            NEXT_ENTRY_ID.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn entry_ids_reject_path_traversal_and_accept_generated_ids() {
        assert!(entry_directory_from(Path::new("/tmp"), "123-4").is_ok());
        for id in ["", "../secret", "1/2", "abc", "1\\2"] {
            assert!(
                entry_directory_from(Path::new("/tmp"), id).is_err(),
                "accepted {id:?}"
            );
        }
    }

    #[test]
    fn copies_and_syncs_file_contents() {
        let dir = temp_dir();
        let source = dir.join("source.raw");
        let destination = dir.join("copy.raw");
        fs::write(&source, b"sample photo data").unwrap();
        transfer::copy_exclusive(&source, &destination, &IoMetrics::default()).unwrap();
        assert_eq!(fs::read(destination).unwrap(), b"sample photo data");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn copy_failure_does_not_create_destination() {
        let dir = temp_dir();
        let result = transfer::copy_exclusive(
            &dir.join("missing"),
            &dir.join("copy"),
            &IoMetrics::default(),
        );
        assert!(result.is_err());
        assert!(!dir.join("copy").exists());
        fs::remove_dir_all(dir).unwrap();
    }
    fn move_item(path: &str) -> MoveTrashItem {
        MoveTrashItem {
            photo_path: path.to_string(),
            rating: Some(4),
            tags: vec!["sky".to_string()],
        }
    }

    #[test]
    fn batch_limits_workers_preserves_order_and_reports_final_failures() {
        use std::sync::{Barrier, atomic::AtomicUsize};
        let items: Vec<_> = (0..6).map(|i| move_item(&i.to_string())).collect();
        let active = AtomicUsize::new(0);
        let max_active = AtomicUsize::new(0);
        let barrier = Barrier::new(2);
        let mut reports = Vec::new();
        let results = run_move_batch(
            &items,
            2,
            |item| {
                let current = active.fetch_add(1, Ordering::SeqCst) + 1;
                max_active.fetch_max(current, Ordering::SeqCst);
                barrier.wait();
                // No worker starts its next item until both have reached this point.
                active.fetch_sub(1, Ordering::SeqCst);
                barrier.wait();
                if item.photo_path == "2" {
                    MoveTrashResult::Failed {
                        photo_path: item.photo_path.clone(),
                        message: "disk full".to_string(),
                    }
                } else {
                    MoveTrashResult::Succeeded {
                        photo_path: item.photo_path.clone(),
                    }
                }
            },
            |progress| reports.push(progress),
        );
        assert_eq!(max_active.load(Ordering::SeqCst), 2);
        for (index, result) in results.iter().enumerate() {
            let value = serde_json::to_value(result).unwrap();
            assert_eq!(value["photoPath"], index.to_string());
        }
        let last = reports.last().unwrap();
        assert_eq!(
            (last.completed, last.total, last.succeeded, last.failed),
            (6, 6, 5, 1)
        );
        assert!(
            reports
                .windows(2)
                .all(|pair| pair[0].completed <= pair[1].completed)
        );
    }

    #[test]
    fn batch_empty_and_worker_panic_keep_a_result_for_every_item() {
        let empty = run_move_batch(&[], 2, |_| unreachable!(), |p| assert_eq!(p.total, 0));
        assert!(empty.is_empty());
        let items = vec![move_item("panic"), move_item("ok")];
        let results = run_move_batch(
            &items,
            1,
            |item| {
                if item.photo_path == "panic" {
                    panic!("simulated file worker failure");
                }
                MoveTrashResult::Succeeded {
                    photo_path: item.photo_path.clone(),
                }
            },
            |_| {},
        );
        assert!(matches!(results[0], MoveTrashResult::NeedsRecovery { .. }));
        assert!(matches!(results[1], MoveTrashResult::Succeeded { .. }));
    }

    #[test]
    fn duplicate_paths_are_rejected_before_processing() {
        let dir = temp_dir();
        let source = dir.join("source.raw");
        fs::write(&source, b"sample").unwrap();
        let alias = dir.join(".").join("source.raw");
        let items = vec![
            move_item(source.to_str().unwrap()),
            move_item(alias.to_str().unwrap()),
        ];
        assert!(validate_move_targets(&items).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn failed_cleanup_is_reported_as_requiring_recovery() {
        let dir = temp_dir();
        let file = dir.join("not-a-directory");
        fs::write(&file, b"retained").unwrap();
        let error = cleanup_move_failure(&file, "copy failed".to_string());
        assert!(error.needs_recovery);
        assert!(file.exists());
        fs::remove_dir_all(dir).unwrap();
    }
    fn write_restore_fixture(entries: &Path, id: &str, destination: &Path, name: &str) {
        let entry_dir = entries.join(id);
        fs::create_dir_all(&entry_dir).unwrap();
        fs::write(entry_dir.join(name), b"photo bytes").unwrap();
        fs::write(
            entry_dir.join(format!("{name}.cosmiclights")),
            b"edit settings",
        )
        .unwrap();
        let manifest = TrashEntryManifest {
            version: 1,
            state: EntryState::Committed,
            id: id.to_string(),
            original_path: destination.join(name).to_str().unwrap().to_string(),
            original_name: name.to_string(),
            deleted_at_unix_ms: 1,
            has_sidecar: true,
            rating: Some(5),
            tags: vec!["sky".to_string()],
        };
        fs::write(
            entry_dir.join("entry.json"),
            serde_json::to_vec(&manifest).unwrap(),
        )
        .unwrap();
    }

    #[test]
    fn restore_batch_copies_files_and_metadata_and_retains_failed_entries() {
        let dir = temp_dir();
        let entries = dir.join("entries");
        let destination = dir.join("photos");
        fs::create_dir_all(&destination).unwrap();
        for (id, name) in [
            ("1", "one.raw"),
            ("2", "two.raw"),
            ("3", "conflict.raw"),
            ("4", "missing.raw"),
        ] {
            write_restore_fixture(&entries, id, &destination, name);
        }
        fs::write(destination.join("conflict.raw"), b"existing photo").unwrap();
        fs::remove_file(entries.join("4/missing.raw.cosmiclights")).unwrap();
        let work = prepare_restore_batch(
            &entries,
            vec!["1".into(), "2".into(), "3".into(), "4".into()],
        )
        .unwrap();
        let mut reports = Vec::new();
        let results = run_restore_batch(
            &work,
            2,
            |item| match restore_prepared_files(
                item.prepared.as_ref().unwrap(),
                &IoMetrics::default(),
            ) {
                Ok(entry) => RestoreTrashResult::Succeeded {
                    id: item.id.clone(),
                    entry,
                },
                Err(error) => RestoreTrashResult::Failed {
                    id: item.id.clone(),
                    message: error.message,
                },
            },
            |progress| reports.push(progress),
        );
        for (index, name) in ["one.raw", "two.raw"].iter().enumerate() {
            let RestoreTrashResult::Succeeded { id, entry } = &results[index] else {
                panic!("restore failed")
            };
            assert_eq!(id, &(index + 1).to_string());
            assert_eq!(entry.rating, Some(5));
            assert_eq!(entry.tags, vec!["sky"]);
            assert_eq!(fs::read(destination.join(name)).unwrap(), b"photo bytes");
            assert_eq!(
                fs::read(destination.join(format!("{name}.cosmiclights"))).unwrap(),
                b"edit settings"
            );
            assert!(!entries.join(id).exists());
        }
        assert_eq!(
            fs::read(destination.join("conflict.raw")).unwrap(),
            b"existing photo"
        );
        assert!(!destination.join("missing.raw").exists());
        assert!(entries.join("3/conflict.raw").exists());
        assert!(entries.join("4/missing.raw").exists());
        let last = reports.last().unwrap();
        assert_eq!(
            (last.total, last.completed, last.succeeded, last.failed),
            (4, 4, 2, 2)
        );
        assert!(matches!(results[2], RestoreTrashResult::Failed { .. }));
        assert!(matches!(results[3], RestoreTrashResult::Failed { .. }));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn restore_preparation_rejects_duplicate_ids_and_overlapping_destinations() {
        let dir = temp_dir();
        let destination = dir.join("photos");
        fs::create_dir_all(&destination).unwrap();
        let entries = dir.join("entries");
        write_restore_fixture(&entries, "1", &destination, "same.raw");
        write_restore_fixture(&entries, "2", &destination, "same.raw");
        write_restore_fixture(&entries, "3", &destination, "same.raw.cosmiclights");
        assert!(prepare_restore_batch(&entries, vec!["1".into(), "1".into()]).is_err());
        for ids in [vec!["1".into(), "2".into()], vec!["1".into(), "3".into()]] {
            let work = prepare_restore_batch(&entries, ids).unwrap();
            assert!(work.iter().all(|item| item.prepared.is_err()));
        }
        assert!(!destination.join("same.raw").exists());
        assert!(entries.join("1/same.raw").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn restored_copy_never_overwrites_or_removes_an_existing_destination() {
        let dir = temp_dir();
        let source = dir.join("source");
        let destination = dir.join("destination");
        fs::write(&source, b"new data").unwrap();
        fs::write(&destination, b"keep me").unwrap();
        assert!(transfer::copy_exclusive(&source, &destination, &IoMetrics::default()).is_err());
        assert_eq!(fs::read(destination).unwrap(), b"keep me");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn restore_empty_batch_reports_zero_and_invalid_entries_do_not_abort_other_work() {
        let results = run_restore_batch(
            &[],
            2,
            |_| unreachable!(),
            |p| assert_eq!((p.completed, p.total), (0, 0)),
        );
        assert!(results.is_empty());
        let dir = temp_dir();
        let work = prepare_restore_batch(&dir, vec!["999".into(), "../bad".into()]).unwrap();
        assert!(work.iter().all(|item| item.prepared.is_err()));
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn metrics_separate_copy_sync_and_errors_for_both_copy_paths() {
        let dir = temp_dir();
        let source = dir.join("source.raw");
        fs::write(&source, b"sample data").unwrap();
        let metrics = IoMetrics::default();
        transfer::copy_exclusive(&source, &dir.join("moved.raw"), &metrics).unwrap();
        assert!(transfer::copy_exclusive(&source, &dir.join("restored.raw"), &metrics).is_ok());
        assert_eq!(metrics.copy_calls.load(Ordering::Relaxed), 2);
        assert_eq!(metrics.sync_calls.load(Ordering::Relaxed), 2);
        assert_eq!(metrics.copied_bytes.load(Ordering::Relaxed), 22);
        assert!(
            transfer::copy_exclusive(&dir.join("missing"), &dir.join("absent"), &metrics).is_err()
        );
        assert_eq!(metrics.copy_errors.load(Ordering::Relaxed), 0);
        assert_eq!(metrics.sync_calls.load(Ordering::Relaxed), 2);
        let _: std::io::Result<()> =
            metrics.sync(|| Err(std::io::Error::other("simulated sync failure")));
        assert_eq!(metrics.sync_errors.load(Ordering::Relaxed), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn metrics_report_sums_are_distinct_from_wall_time_and_count_outcomes() {
        let io = IoMetrics::default();
        io.copy_ns.store(2_000_000_000, Ordering::Relaxed);
        io.sync_ns.store(1_000_000_000, Ordering::Relaxed);
        let report = batch_report(
            vec![true, false],
            8,
            Instant::now(),
            3.0,
            4.0,
            5.0,
            &io,
            |ok| {
                if *ok {
                    BatchOutcome::Succeeded
                } else {
                    BatchOutcome::Failed
                }
            },
        );
        assert_eq!(report.metrics.copy_ms, 2000.0);
        assert_eq!(report.metrics.sync_ms, 1000.0);
        assert_eq!(report.metrics.workers_used, 2);
        assert_eq!(report.metrics.workers_requested, 8);
        assert_eq!((report.metrics.succeeded, report.metrics.failed), (1, 1));
        assert_eq!(report.metrics.lock_wait_ms, 3.0);
    }

    #[test]
    fn all_supported_worker_counts_bound_the_scheduler_and_reject_other_limits() {
        use std::sync::{Barrier, atomic::AtomicUsize};
        assert_eq!(batch_workers(None).unwrap(), 2);
        for workers in [1, 2, 4, 8] {
            assert_eq!(batch_workers(Some(workers)).unwrap(), workers);
            let items = vec![0; 16];
            let barrier = Barrier::new(workers);
            let active = AtomicUsize::new(0);
            let peak = AtomicUsize::new(0);
            let results = run_bounded_batch(
                &items,
                workers,
                |_| {
                    let current = active.fetch_add(1, Ordering::SeqCst) + 1;
                    peak.fetch_max(current, Ordering::SeqCst);
                    barrier.wait();
                    active.fetch_sub(1, Ordering::SeqCst);
                    barrier.wait();
                    true
                },
                |_| false,
                |_| BatchOutcome::Succeeded,
                |_| {},
            );
            assert_eq!(results.len(), 16);
            assert_eq!(peak.load(Ordering::SeqCst), workers);
        }
        for invalid in [0, 3, 5, 16, usize::MAX] {
            assert!(batch_workers(Some(invalid)).is_err());
        }
    }
    #[test]
    fn conflicting_versions_do_not_abort_restoration_of_unrelated_photos() {
        let dir = temp_dir();
        let entries = dir.join("entries");
        let destination = dir.join("photos");
        fs::create_dir_all(&destination).unwrap();
        write_restore_fixture(&entries, "1", &destination, "same.raw");
        write_restore_fixture(&entries, "2", &destination, "same.raw");
        write_restore_fixture(&entries, "3", &destination, "unrelated.raw");
        let work =
            prepare_restore_batch(&entries, vec!["1".into(), "2".into(), "3".into()]).unwrap();
        let mut final_progress = TrashBatchProgress::default();
        let results = run_restore_batch(
            &work,
            2,
            |item| match &item.prepared {
                Err(message) => RestoreTrashResult::Failed {
                    id: item.id.clone(),
                    message: message.clone(),
                },
                Ok(prepared) => match restore_prepared_files(prepared, &IoMetrics::default()) {
                    Ok(entry) => RestoreTrashResult::Succeeded {
                        id: item.id.clone(),
                        entry,
                    },
                    Err(error) => RestoreTrashResult::Failed {
                        id: item.id.clone(),
                        message: error.message,
                    },
                },
            },
            |progress| final_progress = progress,
        );
        assert!(matches!(results[0], RestoreTrashResult::Failed { .. }));
        assert!(matches!(results[1], RestoreTrashResult::Failed { .. }));
        assert!(matches!(results[2], RestoreTrashResult::Succeeded { .. }));
        assert_eq!(
            (
                final_progress.completed,
                final_progress.failed,
                final_progress.succeeded
            ),
            (3, 2, 1)
        );
        assert!(entries.join("1/same.raw").exists());
        assert!(entries.join("2/same.raw").exists());
        assert!(!destination.join("same.raw").exists());
        assert!(destination.join("unrelated.raw").exists());
        assert!(!entries.join("3").exists());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn move_and_restore_rename_photo_and_settings_without_copying_payloads() {
        let dir = temp_dir();
        let originals = dir.join("originals");
        let entries = dir.join("entries");
        let entry_dir = entries.join("1");
        fs::create_dir_all(&originals).unwrap();
        fs::create_dir_all(&entry_dir).unwrap();
        let source = originals.join("photo.raw");
        let settings = originals.join("photo.raw.cosmiclights");
        fs::write(&source, b"photo bytes").unwrap();
        fs::write(&settings, b"settings bytes").unwrap();
        #[cfg(unix)]
        let identity = {
            use std::os::unix::fs::MetadataExt;
            fs::metadata(&source).unwrap().ino()
        };
        let manifest = TrashEntryManifest {
            version: 1,
            state: EntryState::Committed,
            id: "1".into(),
            original_path: source.to_str().unwrap().into(),
            original_name: "photo.raw".into(),
            deleted_at_unix_ms: 1,
            has_sidecar: true,
            rating: Some(5),
            tags: vec!["sky".into()],
        };
        let metrics = IoMetrics::default();
        assert!(move_photo_files(&entry_dir, &manifest, &metrics).is_ok());
        assert!(!source.exists());
        assert!(!settings.exists());
        assert_eq!(
            fs::read(entry_dir.join("photo.raw.cosmiclights")).unwrap(),
            b"settings bytes"
        );
        assert!(read_manifest(&entry_dir, Some("1")).unwrap().state == EntryState::Committed);
        assert_eq!(metrics.copy_calls.load(Ordering::Relaxed), 0);
        assert_eq!(metrics.renamed_files.load(Ordering::Relaxed), 2);
        let prepared = prepare_restore_entry(&entries, "1").unwrap();
        let restored =
            restore_prepared_files(&prepared, &metrics).unwrap_or_else(|e| panic!("{}", e.message));
        assert_eq!(restored.rating, Some(5));
        assert_eq!(restored.tags, vec!["sky"]);
        assert_eq!(fs::read(&source).unwrap(), b"photo bytes");
        assert_eq!(fs::read(&settings).unwrap(), b"settings bytes");
        assert!(!entry_dir.exists());
        assert_eq!(metrics.renamed_files.load(Ordering::Relaxed), 4);
        assert_eq!(metrics.copied_bytes.load(Ordering::Relaxed), 0);
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            assert_eq!(fs::metadata(&source).unwrap().ino(), identity);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn interrupted_entries_keep_their_journal_and_cannot_be_restored_or_cleaned_as_metadata() {
        let dir = temp_dir();
        let entries = dir.join("entries");
        let originals = dir.join("originals");
        fs::create_dir_all(&originals).unwrap();
        write_restore_fixture(&entries, "1", &originals, "photo.raw");
        let entry_dir = entries.join("1");
        let mut manifest = read_manifest(&entry_dir, Some("1")).unwrap();
        manifest.state = EntryState::Restoring;
        write_entry_manifest(&entry_dir, &manifest, &IoMetrics::default(), false).unwrap();
        assert!(prepare_restore_entry(&entries, "1").is_err());
        let summary =
            TrashEntrySummary::new(read_manifest(&entry_dir, Some("1")).unwrap(), &entry_dir);
        assert!(summary.recovery_required);
        assert!(remove_metadata_directory(&entry_dir, &IoMetrics::default()).is_err());
        assert!(entry_dir.join("entry.json").exists());
        assert!(entry_dir.join("photo.raw").exists());
        assert!(entry_dir.join("photo.raw.cosmiclights").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn failed_move_preserves_conflicting_settings_and_records_recovery_if_cleanup_is_blocked() {
        let dir = temp_dir();
        let entries = dir.join("entries");
        let originals = dir.join("originals");
        let entry_dir = entries.join("1");
        fs::create_dir_all(&entry_dir).unwrap();
        fs::create_dir_all(&originals).unwrap();
        let source = originals.join("photo.raw");
        let settings = originals.join("photo.raw.cosmiclights");
        fs::write(&source, b"photo").unwrap();
        fs::write(&settings, b"edits").unwrap();
        fs::write(entry_dir.join("photo.raw.cosmiclights"), b"existing").unwrap();
        let manifest = TrashEntryManifest {
            version: 1,
            state: EntryState::Committed,
            id: "1".into(),
            original_path: source.to_str().unwrap().into(),
            original_name: "photo.raw".into(),
            deleted_at_unix_ms: 1,
            has_sidecar: true,
            rating: None,
            tags: vec![],
        };
        let failure = move_photo_files(&entry_dir, &manifest, &IoMetrics::default())
            .err()
            .unwrap();
        assert!(failure.needs_recovery);
        assert_eq!(fs::read(&source).unwrap(), b"photo");
        assert_eq!(fs::read(&settings).unwrap(), b"edits");
        assert_eq!(
            fs::read(entry_dir.join("photo.raw.cosmiclights")).unwrap(),
            b"existing"
        );
        assert!(
            read_manifest(&entry_dir, Some("1")).unwrap().state == EntryState::RecoveryRequired
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn legacy_manifests_without_state_are_still_restorable() {
        let dir = temp_dir();
        let entries = dir.join("entries");
        let originals = dir.join("originals");
        fs::create_dir_all(&originals).unwrap();
        write_restore_fixture(&entries, "1", &originals, "photo.raw");
        let path = entries.join("1/entry.json");
        let mut json: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        json.as_object_mut().unwrap().remove("state");
        fs::write(&path, serde_json::to_vec(&json).unwrap()).unwrap();
        assert!(prepare_restore_entry(&entries, "1").is_ok());
        fs::remove_dir_all(dir).unwrap();
    }
}
