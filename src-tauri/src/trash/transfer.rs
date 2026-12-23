//! File transfers with atomic destination exclusion and reversible staging.
use super::IoMetrics;
use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};

#[derive(Debug)]
pub(super) struct TransferFailure {
    pub message: String,
    pub needs_recovery: bool,
}

impl From<io::Error> for TransferFailure {
    fn from(error: io::Error) -> Self {
        Self {
            message: error.to_string(),
            needs_recovery: false,
        }
    }
}

/// Unlike std::fs::rename, never replace an existing destination (even a symlink).
#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(super) fn rename_no_replace(source: &Path, destination: &Path) -> io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let source = CString::new(source.as_os_str().as_bytes())
        .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
    let destination = CString::new(destination.as_os_str().as_bytes())
        .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
    // SAFETY: CString supplies valid, NUL-terminated pointers for the duration
    // of the call; these flags request atomic exclusion, never replacement.
    let result = unsafe {
        #[cfg(target_os = "linux")]
        {
            libc::renameat2(
                libc::AT_FDCWD,
                source.as_ptr(),
                libc::AT_FDCWD,
                destination.as_ptr(),
                libc::RENAME_NOREPLACE,
            )
        }
        #[cfg(target_os = "macos")]
        {
            libc::renamex_np(source.as_ptr(), destination.as_ptr(), libc::RENAME_EXCL)
        }
    };
    if result == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(target_os = "windows")]
pub(super) fn rename_no_replace(source: &Path, destination: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileExW(existing: *const u16, destination: *const u16, flags: u32) -> i32;
    }
    fn wide(path: &Path) -> io::Result<Vec<u16>> {
        let mut path: Vec<u16> = path.as_os_str().encode_wide().collect();
        if path.contains(&0) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        path.push(0);
        Ok(path)
    }
    let source = wide(source)?;
    let destination = wide(destination)?;
    // WRITE_THROUGH only: neither REPLACE_EXISTING nor COPY_ALLOWED is set.
    // SAFETY: both UTF-16 buffers are NUL-terminated and live through the call.
    let result = unsafe { MoveFileExW(source.as_ptr(), destination.as_ptr(), 0x8) };
    if result != 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
pub(super) fn rename_no_replace(_: &Path, _: &Path) -> io::Result<()> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "Atomic rename without replacement is not supported on this platform",
    ))
}

pub(super) fn sync_directory(path: &Path, metrics: &IoMetrics) -> io::Result<()> {
    #[cfg(unix)]
    {
        let directory = File::open(path)?;
        metrics.sync(|| directory.sync_all())
    }
    // Windows uses MoveFileExW WRITE_THROUGH; std::fs does not provide a
    // portable directory flush. Do not claim a cross-file atomic transaction.
    #[cfg(not(unix))]
    {
        let _ = (path, metrics);
        Ok(())
    }
}

pub(super) fn copy_exclusive(
    source: &Path,
    destination: &Path,
    metrics: &IoMetrics,
) -> Result<(), TransferFailure> {
    let mut input = File::open(source)?;
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(destination)?;
    let result = (|| -> io::Result<()> {
        let metadata = input.metadata()?;
        let bytes = metrics.copy(|| io::copy(&mut input, &mut output))?;
        if bytes != metadata.len() {
            return Err(io::Error::other("Incomplete copy"));
        }
        output.set_permissions(metadata.permissions())?;
        metrics.sync(|| output.sync_all())
    })();
    drop(output);
    if let Err(error) = result {
        let mut failure = TransferFailure::from(error);
        if let Err(cleanup) = fs::remove_file(destination) {
            failure.needs_recovery = true;
            failure.message.push_str(&format!(
                "; could not remove partial copy {}: {cleanup}",
                destination.display()
            ));
        }
        return Err(failure);
    }
    Ok(())
}

struct StagedFile {
    source: PathBuf,
    destination: PathBuf,
    copied: bool,
    source_removed: bool,
}

impl StagedFile {
    fn stage(
        source: &Path,
        destination: &Path,
        metrics: &IoMetrics,
    ) -> Result<Self, TransferFailure> {
        Self::stage_with(source, destination, metrics, rename_no_replace)
    }

    fn stage_with(
        source: &Path,
        destination: &Path,
        metrics: &IoMetrics,
        rename: impl FnOnce(&Path, &Path) -> io::Result<()>,
    ) -> Result<Self, TransferFailure> {
        if !fs::symlink_metadata(source)?.file_type().is_file() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Photos and settings must be regular files; symbolic links are not moved",
            )
            .into());
        }
        let copied = match metrics.rename(|| rename(source, destination)) {
            Ok(()) => false,
            Err(error) if error.kind() == io::ErrorKind::CrossesDevices => {
                // Copy only for EXDEV/ERROR_NOT_SAME_DEVICE. Other failures
                // (permissions, collisions, unsupported flags) are not retried.
                copy_exclusive(source, destination, metrics)?;
                true
            }
            Err(error) => return Err(error.into()),
        };
        Ok(Self {
            source: source.into(),
            destination: destination.into(),
            copied,
            source_removed: !copied,
        })
    }

    fn sync_locations(&self, metrics: &IoMetrics) -> io::Result<()> {
        sync_directory(self.destination.parent().unwrap(), metrics)?;
        if self.source_removed && self.source.parent() != self.destination.parent() {
            sync_directory(self.source.parent().unwrap(), metrics)?;
        }
        Ok(())
    }

    fn remove_source(&mut self, metrics: &IoMetrics) -> io::Result<()> {
        if self.copied {
            fs::remove_file(&self.source)?;
            self.source_removed = true;
            sync_directory(self.source.parent().unwrap(), metrics)?;
        }
        Ok(())
    }

    fn rollback(&mut self, metrics: &IoMetrics) -> Result<(), TransferFailure> {
        if self.source_removed {
            // Reversal also excludes existing files, including a new file
            // created at the original path by another process during the move.
            let mut reverse = Self::stage(&self.destination, &self.source, metrics)?;
            reverse.sync_locations(metrics)?;
            reverse.remove_source(metrics)?;
        } else {
            // A cross-device staged copy still has its original intact.
            fs::remove_file(&self.destination)?;
            sync_directory(self.destination.parent().unwrap(), metrics)?;
        }
        Ok(())
    }
}

/// Caller must persist an in-progress manifest before entering. On any failure
/// reverse every completed step, preserving all files if reversal is blocked.
pub(super) fn transfer_pair(
    photo: (&Path, &Path),
    sidecar: Option<(&Path, &Path)>,
    metrics: &IoMetrics,
    finish: impl FnOnce() -> Result<(), String>,
) -> Result<(), TransferFailure> {
    transfer_pair_with(photo, sidecar, metrics, finish, StagedFile::stage)
}

fn transfer_pair_with(
    photo: (&Path, &Path),
    sidecar: Option<(&Path, &Path)>,
    metrics: &IoMetrics,
    finish: impl FnOnce() -> Result<(), String>,
    stage: impl Fn(&Path, &Path, &IoMetrics) -> Result<StagedFile, TransferFailure>,
) -> Result<(), TransferFailure> {
    let mut staged = Vec::with_capacity(2);
    let result = (|| -> Result<(), TransferFailure> {
        staged.push(stage(photo.0, photo.1, metrics)?);
        if let Some((source, destination)) = sidecar {
            staged.push(stage(source, destination, metrics)?);
        }
        // Destination paths must be durable before removing any copied source.
        for file in &staged {
            file.sync_locations(metrics)?;
        }
        for file in &mut staged {
            file.remove_source(metrics)?;
        }
        finish().map_err(|message| TransferFailure {
            message,
            needs_recovery: false,
        })
    })();
    if let Err(mut failure) = result {
        for file in staged.iter_mut().rev() {
            if let Err(error) = file.rollback(metrics) {
                failure.needs_recovery = true;
                failure.message.push_str(&format!(
                    "; rollback {} failed: {}",
                    file.destination.display(),
                    error.message
                ));
            }
        }
        return Err(failure);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::Ordering;
    fn dir() -> PathBuf {
        super::super::tests::temp_dir()
    }

    #[test]
    fn native_rename_is_exclusive_including_dangling_symlinks() {
        let dir = dir();
        let source = dir.join("source");
        let destination = dir.join("dest");
        fs::write(&source, b"photo").unwrap();
        fs::write(&destination, b"existing").unwrap();
        assert!(rename_no_replace(&source, &destination).is_err());
        assert_eq!(fs::read(&source).unwrap(), b"photo");
        assert_eq!(fs::read(&destination).unwrap(), b"existing");
        fs::remove_file(&destination).unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.join("absent"), &destination).unwrap();
            assert!(rename_no_replace(&source, &destination).is_err());
            assert!(
                fs::symlink_metadata(&destination)
                    .unwrap()
                    .file_type()
                    .is_symlink()
            );
            fs::remove_file(&destination).unwrap();
        }
        rename_no_replace(&source, &destination).unwrap();
        assert!(!source.exists());
        assert_eq!(fs::read(&destination).unwrap(), b"photo");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cross_device_fallback_copies_and_syncs_before_deleting_source() {
        let dir = dir();
        let source = dir.join("source");
        let destination = dir.join("dest");
        fs::write(&source, b"photo").unwrap();
        let metrics = IoMetrics::default();
        let mut file = StagedFile::stage_with(&source, &destination, &metrics, |_, _| {
            Err(io::ErrorKind::CrossesDevices.into())
        })
        .unwrap();
        assert!(source.exists());
        assert_eq!(fs::read(&destination).unwrap(), b"photo");
        assert_eq!(metrics.copy_calls.load(Ordering::Relaxed), 1);
        assert_eq!(metrics.sync_calls.load(Ordering::Relaxed), 1);
        file.sync_locations(&metrics).unwrap();
        file.remove_source(&metrics).unwrap();
        assert!(!source.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn other_rename_errors_do_not_trigger_copy_and_cross_device_copy_is_exclusive() {
        let dir = dir();
        let source = dir.join("source");
        let destination = dir.join("dest");
        fs::write(&source, b"photo").unwrap();
        let metrics = IoMetrics::default();
        assert!(
            StagedFile::stage_with(&source, &destination, &metrics, |_, _| Err(
                io::ErrorKind::PermissionDenied.into()
            ))
            .is_err()
        );
        assert_eq!(metrics.copy_calls.load(Ordering::Relaxed), 0);
        fs::write(&destination, b"existing").unwrap();
        assert!(
            StagedFile::stage_with(&source, &destination, &metrics, |_, _| Err(
                io::ErrorKind::CrossesDevices.into()
            ))
            .is_err()
        );
        assert_eq!(fs::read(&destination).unwrap(), b"existing");
        assert!(source.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn pair_rolls_back_photo_if_sidecar_fails_without_overwriting_conflict() {
        let dir = dir();
        let source = dir.join("source");
        let dest = dir.join("dest");
        let settings = dir.join("settings");
        let conflict = dir.join("conflict");
        fs::write(&source, b"photo").unwrap();
        fs::write(&settings, b"edits").unwrap();
        fs::write(&conflict, b"existing").unwrap();
        let error = transfer_pair(
            (&source, &dest),
            Some((&settings, &conflict)),
            &IoMetrics::default(),
            || Ok(()),
        )
        .unwrap_err();
        assert!(!error.needs_recovery);
        assert_eq!(fs::read(&source).unwrap(), b"photo");
        assert_eq!(fs::read(&settings).unwrap(), b"edits");
        assert_eq!(fs::read(&conflict).unwrap(), b"existing");
        assert!(!dest.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn blocked_rollback_keeps_last_copies_and_never_replaces_new_source() {
        let dir = dir();
        let source = dir.join("source");
        let dest = dir.join("dest");
        let settings = dir.join("settings");
        let dest_settings = dir.join("dest_settings");
        fs::write(&source, b"photo").unwrap();
        fs::write(&settings, b"edits").unwrap();
        let error = transfer_pair(
            (&source, &dest),
            Some((&settings, &dest_settings)),
            &IoMetrics::default(),
            || {
                fs::write(&source, b"new external file").unwrap();
                Err("commit failed".to_string())
            },
        )
        .unwrap_err();
        assert!(error.needs_recovery);
        assert_eq!(fs::read(&dest).unwrap(), b"photo");
        assert_eq!(fs::read(&source).unwrap(), b"new external file");
        assert_eq!(fs::read(&settings).unwrap(), b"edits");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn simulated_cross_device_pair_keeps_both_sources_until_both_copies_are_ready() {
        let dir = dir();
        let source = dir.join("photo");
        let settings = dir.join("settings");
        let dest = dir.join("dest");
        let dest_settings = dir.join("dest_settings");
        fs::write(&source, b"photo").unwrap();
        fs::write(&settings, b"edits").unwrap();
        let metrics = IoMetrics::default();
        transfer_pair_with(
            (&source, &dest),
            Some((&settings, &dest_settings)),
            &metrics,
            || Ok(()),
            |src, dst, io| {
                assert!(source.exists());
                assert!(settings.exists());
                StagedFile::stage_with(src, dst, io, |_, _| {
                    Err(io::ErrorKind::CrossesDevices.into())
                })
            },
        )
        .unwrap();
        assert!(!source.exists());
        assert!(!settings.exists());
        assert_eq!(fs::read(&dest).unwrap(), b"photo");
        assert_eq!(fs::read(&dest_settings).unwrap(), b"edits");
        assert_eq!(metrics.copy_calls.load(Ordering::Relaxed), 2);
        assert_eq!(metrics.cross_device_fallbacks.load(Ordering::Relaxed), 2);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn simulated_cross_device_sidecar_failure_removes_only_the_staged_copy() {
        let dir = dir();
        let source = dir.join("photo");
        let settings = dir.join("settings");
        let dest = dir.join("dest");
        let dest_settings = dir.join("dest_settings");
        fs::write(&source, b"photo").unwrap();
        fs::write(&settings, b"edits").unwrap();
        fs::write(&dest_settings, b"existing").unwrap();
        let failure = transfer_pair_with(
            (&source, &dest),
            Some((&settings, &dest_settings)),
            &IoMetrics::default(),
            || Ok(()),
            |src, dst, io| {
                StagedFile::stage_with(src, dst, io, |_, _| {
                    Err(io::ErrorKind::CrossesDevices.into())
                })
            },
        )
        .unwrap_err();
        assert!(!failure.needs_recovery);
        assert!(!dest.exists());
        assert_eq!(fs::read(&source).unwrap(), b"photo");
        assert_eq!(fs::read(&settings).unwrap(), b"edits");
        assert_eq!(fs::read(&dest_settings).unwrap(), b"existing");
        fs::remove_dir_all(dir).unwrap();
    }
}
