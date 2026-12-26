//! Minimal runtime binding to libgphoto2's public C API. All handles are opaque;
//! no private layouts or camera-specific USB protocol are reimplemented here.
//! Function signatures follow gphoto2-camera.h, -context.h, -list.h, -file.h
//! and libgphoto2_port's gphoto2-port-info-list.h.
use super::{CameraFileInfo, CameraImage, CameraSelection, CameraSource};
use libloading::Library;
use std::ffi::{CStr, CString, c_char, c_int, c_void};
use std::fs::File;
use std::io::Write;
use std::os::fd::{AsRawFd, IntoRawFd};
use std::ptr;

type Handle = *mut c_void;

const MAX_PREVIEW_BYTES: usize = 8 * 1024 * 1024;

#[repr(C)]
struct FileHandler {
    size: unsafe extern "C" fn(Handle, *mut u64) -> c_int,
    read: unsafe extern "C" fn(Handle, *mut u8, *mut u64) -> c_int,
    write: unsafe extern "C" fn(Handle, *mut u8, *mut u64) -> c_int,
}

#[derive(Default)]
struct PreviewBuffer {
    bytes: Vec<u8>,
    offset: usize,
}

struct DetailSink<'a> {
    file: &'a File,
    written: u64,
    failed: bool,
}

unsafe extern "C" fn detail_size(private: Handle, size: *mut u64) -> c_int {
    if private.is_null() || size.is_null() {
        return -1;
    }
    unsafe {
        *size = (*(private as *mut DetailSink<'_>)).written;
    }
    0
}

unsafe extern "C" fn detail_read(_: Handle, _: *mut u8, length: *mut u64) -> c_int {
    if length.is_null() {
        return -1;
    }
    unsafe {
        *length = 0;
    }
    0
}

unsafe extern "C" fn detail_write(private: Handle, data: *mut u8, length: *mut u64) -> c_int {
    if private.is_null() || data.is_null() || length.is_null() {
        return -1;
    }
    unsafe {
        let sink = &mut *(private as *mut DetailSink<'_>);
        let count = match usize::try_from(*length) {
            Ok(count) => count,
            Err(_) => {
                *length = 0;
                sink.failed = true;
                return -1;
            }
        };
        if count as u64 > super::detail::MAX_DETAIL_BYTES.saturating_sub(sink.written) {
            *length = 0;
            sink.failed = true;
            return -1;
        }
        let bytes = std::slice::from_raw_parts(data, count);
        match sink.file.write_all(bytes) {
            Ok(()) => {
                sink.written += count as u64;
                0
            }
            Err(_) => {
                *length = 0;
                sink.failed = true;
                -1
            }
        }
    }
}

unsafe extern "C" fn preview_size(private: Handle, size: *mut u64) -> c_int {
    if private.is_null() || size.is_null() {
        return -1;
    }
    // SAFETY: libgphoto2 calls these synchronous callbacks with the stack-owned
    // PreviewBuffer passed to gp_file_new_from_handler and valid out-pointers.
    unsafe {
        *size = (*(private as *mut PreviewBuffer)).bytes.len() as u64;
    }
    0
}

unsafe extern "C" fn preview_read(private: Handle, data: *mut u8, length: *mut u64) -> c_int {
    if private.is_null() || data.is_null() || length.is_null() {
        return -1;
    }
    unsafe {
        let buffer = &mut *(private as *mut PreviewBuffer);
        let count = (*length).min(buffer.bytes.len().saturating_sub(buffer.offset) as u64) as usize;
        std::ptr::copy(buffer.bytes.as_ptr().add(buffer.offset), data, count);
        buffer.offset += count;
        *length = count as u64;
    }
    0
}

unsafe extern "C" fn preview_write(private: Handle, data: *mut u8, length: *mut u64) -> c_int {
    if private.is_null() || length.is_null() {
        return -1;
    }
    unsafe {
        let buffer = &mut *(private as *mut PreviewBuffer);
        let count = match usize::try_from(*length) {
            Ok(count) => count,
            Err(_) => {
                *length = 0;
                return -1;
            }
        };
        if count > MAX_PREVIEW_BYTES.saturating_sub(buffer.bytes.len())
            || (count > 0 && data.is_null())
            || buffer.bytes.try_reserve(count).is_err()
        {
            *length = 0;
            return -1;
        }
        if count > 0 {
            buffer
                .bytes
                .extend_from_slice(std::slice::from_raw_parts(data, count));
        }
    }
    0
}

fn load_library(names: &[&str]) -> Result<Library, String> {
    let mut errors = Vec::new();
    for name in names {
        // SAFETY: Load only known library filenames using the OS loader. The
        // library is retained in Api until every native object has been freed.
        match unsafe { Library::new(name) } {
            Ok(library) => return Ok(library),
            Err(error) => errors.push(error.to_string()),
        }
    }
    Err(format!(
        "Install the libgphoto2 runtime and camera/USB drivers to import photos: {}",
        errors.join("; ")
    ))
}

macro_rules! api {
    ($core:ident, $port:ident; $($name:ident: $signature:ty = $library:ident;)*) => {
        struct Api {
            $($name: $signature,)*
            _core: Library,
            _port: Library,
        }
        impl Api {
            fn load() -> Result<Self, String> {
                #[cfg(target_os = "macos")]
                let $core = load_library(&["libgphoto2.6.dylib", "libgphoto2.dylib"])?;
                #[cfg(not(target_os = "macos"))]
                let $core = load_library(&["libgphoto2.so.6"])?;
                #[cfg(target_os = "macos")]
                let $port = load_library(&["libgphoto2_port.12.dylib", "libgphoto2_port.dylib"])?;
                #[cfg(not(target_os = "macos"))]
                let $port = load_library(&["libgphoto2_port.so.12"])?;
                Ok(Self {
                    $(
                        // SAFETY: Each type below matches its public C
                        // declaration. Both libraries outlive these pointers.
                        $name: unsafe { *$library.get::<$signature>(concat!(stringify!($name), "\0").as_bytes())
                            .map_err(|error| format!("Incompatible libgphoto2: {}: {error}", stringify!($name)))? },
                    )*
                    _core: $core, _port: $port,
                })
            }
        }
    }
}

api! {
    core, port;
    gp_context_new: unsafe extern "C" fn() -> Handle = core;
    gp_context_unref: unsafe extern "C" fn(Handle) = core;
    gp_camera_new: unsafe extern "C" fn(*mut Handle) -> c_int = core;
    gp_camera_unref: unsafe extern "C" fn(Handle) -> c_int = core;
    gp_camera_init: unsafe extern "C" fn(Handle, Handle) -> c_int = core;
    gp_camera_exit: unsafe extern "C" fn(Handle, Handle) -> c_int = core;
    gp_camera_set_port_info: unsafe extern "C" fn(Handle, Handle) -> c_int = core;
    gp_camera_get_port_info: unsafe extern "C" fn(Handle, *mut Handle) -> c_int = core;
    gp_port_info_list_new: unsafe extern "C" fn(*mut Handle) -> c_int = port;
    gp_port_info_list_free: unsafe extern "C" fn(Handle) -> c_int = port;
    gp_port_info_list_load: unsafe extern "C" fn(Handle) -> c_int = port;
    gp_port_info_list_lookup_path: unsafe extern "C" fn(Handle, *const c_char) -> c_int = port;
    gp_port_info_list_get_info: unsafe extern "C" fn(Handle, c_int, *mut Handle) -> c_int = port;
    gp_port_info_get_path: unsafe extern "C" fn(Handle, *mut *mut c_char) -> c_int = port;
    gp_list_new: unsafe extern "C" fn(*mut Handle) -> c_int = core;
    gp_list_free: unsafe extern "C" fn(Handle) -> c_int = core;
    gp_list_count: unsafe extern "C" fn(Handle) -> c_int = core;
    gp_list_get_name: unsafe extern "C" fn(Handle, c_int, *mut *const c_char) -> c_int = core;
    gp_camera_folder_list_files: unsafe extern "C" fn(Handle, *const c_char, Handle, Handle) -> c_int = core;
    gp_camera_folder_list_folders: unsafe extern "C" fn(Handle, *const c_char, Handle, Handle) -> c_int = core;
    gp_file_new_from_fd: unsafe extern "C" fn(*mut Handle, c_int) -> c_int = core;
    gp_file_new_from_handler: unsafe extern "C" fn(*mut Handle, *mut FileHandler, Handle) -> c_int = core;
    gp_file_unref: unsafe extern "C" fn(Handle) -> c_int = core;
    gp_camera_file_delete: unsafe extern "C" fn(Handle, *const c_char, *const c_char, Handle) -> c_int = core;
    gp_camera_file_get: unsafe extern "C" fn(Handle, *const c_char, *const c_char, c_int, Handle, Handle) -> c_int = core;
    gp_result_as_string: unsafe extern "C" fn(c_int) -> *const c_char = core;
}

impl Api {
    fn check(&self, code: c_int, operation: &str) -> Result<c_int, String> {
        if code >= 0 {
            return Ok(code);
        }
        // SAFETY: gp_result_as_string returns a static NUL-terminated string.
        let pointer = unsafe { (self.gp_result_as_string)(code) };
        let message = if pointer.is_null() {
            "Unknown error".into()
        } else {
            unsafe { CStr::from_ptr(pointer) }.to_string_lossy()
        };
        Err(format!(
            "{operation}: {message} (libgphoto2 {code}). Check USB permissions and whether another application is using the camera"
        ))
    }

    fn path(&self, info: Handle) -> Result<String, String> {
        let mut path = ptr::null_mut();
        // SAFETY: info is borrowed from a live port list or camera; path is a
        // valid output pointer. Copy the borrowed C string before its owner dies.
        self.check(
            unsafe { (self.gp_port_info_get_path)(info, &mut path) },
            "Read USB port",
        )?;
        copy_string(path)
    }
}

/// Extract mounted roots, never activation roots of unmounted volumes.
#[cfg(target_os = "linux")]
fn gvfs_camera_mounts(listing: &str, selected: &CameraSelection) -> Vec<String> {
    let device = format!(
        "unix-device: '/dev/bus/usb/{:03}/{:03}'",
        selected.bus, selected.address
    );
    let mut selected_volume = false;
    let mut roots = Vec::new();
    for line in listing.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("Volume(") || trimmed.starts_with("Drive(") {
            selected_volume = false;
        }
        if trimmed == device {
            selected_volume = true;
        }
        if !trimmed.starts_with("Mount(") {
            continue;
        }
        let Some((_, root)) = trimmed.rsplit_once(" -> ") else {
            continue;
        };
        let root = root.trim();
        for scheme in ["gphoto2", "mtp"] {
            let usb = format!(
                "{scheme}://[usb:{:03},{:03}]/",
                selected.bus, selected.address
            );
            let encoded = format!(
                "{scheme}://[usb%3A{:03}%2C{:03}]/",
                selected.bus, selected.address
            );
            if root.starts_with(&format!("{scheme}://"))
                && (selected_volume || root == usb || root.eq_ignore_ascii_case(&encoded))
            {
                roots.push(root.to_string());
            }
        }
    }
    roots.sort();
    roots.dedup();
    roots
}

/// Release only existing mounts belonging to the selected USB camera.
#[cfg(target_os = "linux")]
fn release_gvfs_mount(selected: &CameraSelection) -> Result<(), String> {
    use std::process::{Command, Stdio};
    let mounts = match Command::new("timeout")
        .args(["5", "gio", "mount", "-l", "-i"])
        .stdin(Stdio::null())
        .output()
    {
        Ok(output) if output.status.success() => {
            String::from_utf8_lossy(&output.stdout).into_owned()
        }
        _ => return Ok(()), // GVFS/GIO is optional; direct USB remains available.
    };
    for uri in gvfs_camera_mounts(&mounts, selected) {
        let output = Command::new("timeout")
            .args(["10", "gio", "mount", "-u", &uri])
            .stdin(Stdio::null())
            .output()
            .map_err(|error| format!("Could not release the selected camera from GVFS: {error}"))?;
        if !output.status.success() {
            return Err(format!(
                "Could not unmount the selected camera: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
    }
    Ok(())
}

#[cfg(not(target_os = "linux"))]
fn release_gvfs_mount(_: &CameraSelection) -> Result<(), String> {
    Ok(())
}

pub(super) struct Camera {
    api: Api,
    camera: Handle,
    context: Handle,
    ports: Handle,
    initialized: bool,
}

impl Camera {
    pub(super) fn delete(&self, image: &CameraFileInfo) -> Result<(), String> {
        let folder = CString::new(image.folder.as_str()).map_err(|error| error.to_string())?;
        let name = CString::new(image.name.as_str()).map_err(|error| error.to_string())?;
        // SAFETY: The session is live and both strings outlive the native call.
        self.api.check(
            unsafe {
                (self.api.gp_camera_file_delete)(
                    self.camera,
                    folder.as_ptr(),
                    name.as_ptr(),
                    self.context,
                )
            },
            "Delete camera image",
        )?;
        Ok(())
    }

    pub(super) fn download_detail(
        &self,
        image: &CameraFileInfo,
        output: &File,
    ) -> Result<(), String> {
        let folder = CString::new(image.folder.as_str()).map_err(|error| error.to_string())?;
        let name = CString::new(image.name.as_str()).map_err(|error| error.to_string())?;
        let mut sink = DetailSink {
            file: output,
            written: 0,
            failed: false,
        };
        let mut handler = FileHandler {
            size: detail_size,
            read: detail_read,
            write: detail_write,
        };
        let mut file = ptr::null_mut();
        self.api.check(
            unsafe {
                (self.api.gp_file_new_from_handler)(
                    &mut file,
                    &mut handler,
                    &mut sink as *mut DetailSink<'_> as Handle,
                )
            },
            "Create camera detail stream",
        )?;
        let file = NativeFile {
            api: &self.api,
            handle: file,
        };
        // GP_FILE_TYPE_NORMAL=1 is used only after the user asks to inspect this photo in detail.
        let result = self.api.check(
            unsafe {
                (self.api.gp_camera_file_get)(
                    self.camera,
                    folder.as_ptr(),
                    name.as_ptr(),
                    1,
                    file.handle,
                    self.context,
                )
            },
            "Read full-resolution camera image",
        );
        drop(file);
        if sink.failed {
            return Err("Camera detail download failed or exceeded the 256 MiB limit".into());
        }
        result.map(|_| ())
    }

    pub(super) fn preview(&self, image: &CameraFileInfo) -> Result<Vec<u8>, String> {
        let folder = CString::new(image.folder.as_str()).map_err(|error| error.to_string())?;
        let name = CString::new(image.name.as_str()).map_err(|error| error.to_string())?;
        let mut buffer = PreviewBuffer::default();
        let mut handler = FileHandler {
            size: preview_size,
            read: preview_read,
            write: preview_write,
        };
        let mut file = ptr::null_mut();
        // SAFETY: Handler and buffer live until the native file is dropped;
        // camera/file calls are synchronous and stay on this worker thread.
        self.api.check(
            unsafe {
                (self.api.gp_file_new_from_handler)(
                    &mut file,
                    &mut handler,
                    &mut buffer as *mut PreviewBuffer as Handle,
                )
            },
            "Create camera preview stream",
        )?;
        let file = NativeFile {
            api: &self.api,
            handle: file,
        };
        // GP_FILE_TYPE_PREVIEW=0 only. Never fall back to a full original/RAW.
        self.api.check(
            unsafe {
                (self.api.gp_camera_file_get)(
                    self.camera,
                    folder.as_ptr(),
                    name.as_ptr(),
                    0,
                    file.handle,
                    self.context,
                )
            },
            "Read camera preview",
        )?;
        drop(file);
        Ok(buffer.bytes)
    }

    pub(super) fn open(selected: &CameraSelection) -> Result<Self, String> {
        let mut session = Self {
            api: Api::load()?,
            camera: ptr::null_mut(),
            context: ptr::null_mut(),
            ports: ptr::null_mut(),
            initialized: false,
        };
        // SAFETY: Context has no inputs; NULL denotes allocation failure.
        session.context = unsafe { (session.api.gp_context_new)() };
        if session.context.is_null() {
            return Err("Could not allocate a camera context".into());
        }
        let api = &session.api;
        let mut camera = ptr::null_mut();
        // SAFETY: All out-pointers below refer to initialized local pointers.
        // Store ownership in session only after a successful allocation.
        api.check(
            unsafe { (api.gp_camera_new)(&mut camera) },
            "Create camera session",
        )?;
        session.camera = camera;
        let mut ports = ptr::null_mut();
        api.check(
            unsafe { (api.gp_port_info_list_new)(&mut ports) },
            "Create USB port list",
        )?;
        session.ports = ports;
        api.check(
            unsafe { (api.gp_port_info_list_load)(ports) },
            "Load USB drivers",
        )?;
        let expected_port = format!("usb:{:03},{:03}", selected.bus, selected.address);
        let port = CString::new(expected_port.as_str()).map_err(|error| error.to_string())?;
        let index = api.check(
            unsafe { (api.gp_port_info_list_lookup_path)(ports, port.as_ptr()) },
            "Find selected USB port",
        )?;
        let mut info = ptr::null_mut();
        api.check(
            unsafe { (api.gp_port_info_list_get_info)(ports, index, &mut info) },
            "Read selected USB port",
        )?;
        if api.path(info)? != expected_port {
            return Err("The selected camera USB port is unavailable".into());
        }
        api.check(
            unsafe { (api.gp_camera_set_port_info)(camera, info) },
            "Select camera USB port",
        )?;
        let release_error = release_gvfs_mount(selected).err();
        // libgphoto2 detects the driver at this explicit USB port. Its init
        // implementation rejects an absent port rather than picking camera 0.
        api.check(
            unsafe { (api.gp_camera_init)(camera, session.context) },
            "Open selected camera",
        )
        .map_err(|error| match release_error {
            Some(release) => format!("{error}. {release}"),
            None => error,
        })?;
        session.initialized = true;
        let mut actual_info = ptr::null_mut();
        api.check(
            unsafe { (api.gp_camera_get_port_info)(camera, &mut actual_info) },
            "Verify selected camera port",
        )?;
        if api.path(actual_info)? != expected_port {
            return Err("Camera initialization selected a different USB port".into());
        }
        Ok(session)
    }

    fn list(&self, folder: &str, folders: bool) -> Result<Vec<String>, String> {
        let folder = CString::new(folder).map_err(|error| error.to_string())?;
        let mut list = ptr::null_mut();
        // SAFETY: Valid camera/context handles, owned for the entire call.
        self.api.check(
            unsafe { (self.api.gp_list_new)(&mut list) },
            "Create camera file list",
        )?;
        let list = NativeList {
            api: &self.api,
            handle: list,
        };
        let function = if folders {
            self.api.gp_camera_folder_list_folders
        } else {
            self.api.gp_camera_folder_list_files
        };
        self.api.check(
            unsafe { function(self.camera, folder.as_ptr(), list.handle, self.context) },
            "List camera folder",
        )?;
        let count = self.api.check(
            unsafe { (self.api.gp_list_count)(list.handle) },
            "Read camera file count",
        )?;
        if count as usize > super::MAX_IMAGES {
            return Err("Camera directory contains too many entries".into());
        }
        let mut names = Vec::with_capacity(count as usize);
        for index in 0..count {
            let mut name = ptr::null();
            self.api.check(
                unsafe { (self.api.gp_list_get_name)(list.handle, index, &mut name) },
                "Read camera filename",
            )?;
            names.push(copy_string(name)?);
        }
        Ok(names)
    }
}

impl CameraSource for Camera {
    fn files(&self, folder: &str) -> Result<Vec<String>, String> {
        self.list(folder, false)
    }
    fn folders(&self, folder: &str) -> Result<Vec<String>, String> {
        self.list(folder, true)
    }

    fn download(&self, image: &CameraImage, output: &File) -> Result<(), String> {
        let folder = CString::new(image.folder.as_str()).map_err(|error| error.to_string())?;
        let name = CString::new(image.name.as_str()).map_err(|error| error.to_string())?;
        let descriptor = output.try_clone().map_err(|error| error.to_string())?;
        let mut file = ptr::null_mut();
        // SAFETY: The fresh file is open read/write. On success CameraFile owns
        // the duplicate fd and closes it on unref. On allocation failure the
        // Rust File retains ownership. No image-sized memory allocation occurs.
        self.api.check(
            unsafe { (self.api.gp_file_new_from_fd)(&mut file, descriptor.as_raw_fd()) },
            "Create camera download stream",
        )?;
        let _owned_by_gphoto = descriptor.into_raw_fd();
        let file = NativeFile {
            api: &self.api,
            handle: file,
        };
        // GP_FILE_TYPE_NORMAL=1 downloads the original (including RAW files),
        // not an embedded thumbnail or a rendered preview.
        self.api.check(
            unsafe {
                (self.api.gp_camera_file_get)(
                    self.camera,
                    folder.as_ptr(),
                    name.as_ptr(),
                    1,
                    file.handle,
                    self.context,
                )
            },
            "Download camera image",
        )?;
        Ok(())
    }
}

fn copy_string(pointer: *const c_char) -> Result<String, String> {
    if pointer.is_null() {
        return Err("libgphoto2 returned a missing string".into());
    }
    // SAFETY: Only called with string pointers from live native API objects.
    unsafe { CStr::from_ptr(pointer) }
        .to_str()
        .map(str::to_owned)
        .map_err(|_| "The camera returned a filename that is not valid UTF-8".into())
}

struct NativeList<'a> {
    api: &'a Api,
    handle: Handle,
}
impl Drop for NativeList<'_> {
    fn drop(&mut self) {
        // SAFETY: This wrapper uniquely owns the successfully allocated list.
        unsafe {
            (self.api.gp_list_free)(self.handle);
        }
    }
}
struct NativeFile<'a> {
    api: &'a Api,
    handle: Handle,
}
impl Drop for NativeFile<'_> {
    fn drop(&mut self) {
        // SAFETY: This wrapper uniquely owns the CameraFile and its duplicate fd.
        unsafe {
            (self.api.gp_file_unref)(self.handle);
        }
    }
}
impl Drop for Camera {
    fn drop(&mut self) {
        // SAFETY: Native resources are freed before Api unloads the libraries.
        // A failed constructor stores only successfully allocated handles.
        unsafe {
            if self.initialized {
                (self.api.gp_camera_exit)(self.camera, self.context);
            }
            if !self.camera.is_null() {
                (self.api.gp_camera_unref)(self.camera);
            }
            if !self.ports.is_null() {
                (self.api.gp_port_info_list_free)(self.ports);
            }
            if !self.context.is_null() {
                (self.api.gp_context_unref)(self.context);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_callbacks_accept_chunks_and_reject_oversized_data() {
        let mut buffer = PreviewBuffer::default();
        let private = &mut buffer as *mut PreviewBuffer as Handle;
        let mut bytes = *b"preview";
        let mut count = bytes.len() as u64;
        unsafe {
            assert_eq!(preview_write(private, bytes.as_mut_ptr(), &mut count), 0);
            let mut size = 0;
            assert_eq!(preview_size(private, &mut size), 0);
            assert_eq!(size, 7);
            let mut output = [0; 3];
            count = 3;
            assert_eq!(preview_read(private, output.as_mut_ptr(), &mut count), 0);
            assert_eq!(&output, b"pre");
            count = MAX_PREVIEW_BYTES as u64 + 1;
            assert!(preview_write(private, bytes.as_mut_ptr(), &mut count) < 0);
            assert_eq!(count, 0);
            assert!(preview_write(private, ptr::null_mut(), ptr::null_mut()) < 0);
        }
        assert_eq!(&buffer.bytes, b"preview");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn only_mounted_roots_of_selected_camera_are_released() {
        let selected = CameraSelection {
            bus: 1,
            address: 7,
            vendor_id: 0,
            product_id: 0,
        };
        let volume = "Volume(0): Canon\n  unix-device: '/dev/bus/usb/001/007'\n  activation_root=gphoto2://Canon/\n";
        assert!(gvfs_camera_mounts(volume, &selected).is_empty());
        let mounted = format!(
            "{volume}  Mount(0): Canon -> gphoto2://Canon/\nVolume(1): Other\n  unix-device: '/dev/bus/usb/001/008'\n  Mount(1): Other -> gphoto2://Other/\n"
        );
        assert_eq!(
            gvfs_camera_mounts(&mounted, &selected),
            vec!["gphoto2://Canon/"]
        );
        assert_eq!(
            gvfs_camera_mounts(
                "Mount(0): Canon -> gphoto2://[usb%3A001%2C007]/\n",
                &selected
            ),
            vec!["gphoto2://[usb%3A001%2C007]/"]
        );
    }

    #[test]
    #[ignore = "Requires the system libgphoto2 runtime; does not open a camera"]
    fn installed_runtime_loads_public_api_and_allocates_handles() {
        let api = Api::load().expect("load libgphoto2 public symbols");
        unsafe {
            let context = (api.gp_context_new)();
            assert!(!context.is_null());
            let mut list = ptr::null_mut();
            api.check((api.gp_list_new)(&mut list), "allocate list")
                .unwrap();
            assert_eq!((api.gp_list_count)(list), 0);
            (api.gp_list_free)(list);
            (api.gp_context_unref)(context);

            // Exercise the real C handler ABI without opening a USB device.
            let mut buffer = PreviewBuffer::default();
            let mut handler = FileHandler {
                size: preview_size,
                read: preview_read,
                write: preview_write,
            };
            let mut file = ptr::null_mut();
            api.check(
                (api.gp_file_new_from_handler)(
                    &mut file,
                    &mut handler,
                    &mut buffer as *mut PreviewBuffer as Handle,
                ),
                "allocate preview handler",
            )
            .unwrap();
            let file = NativeFile {
                api: &api,
                handle: file,
            };
            let append = api
                ._core
                .get::<unsafe extern "C" fn(Handle, *const c_char, std::ffi::c_ulong) -> c_int>(
                    b"gp_file_append\0",
                )
                .unwrap();
            api.check(
                append(file.handle, b"preview".as_ptr().cast(), 7),
                "write preview handler",
            )
            .unwrap();
            drop(file);
            assert_eq!(&buffer.bytes, b"preview");
        }
    }
}
