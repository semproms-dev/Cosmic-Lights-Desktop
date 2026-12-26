# Camera import backend

Registered command: `import_camera_images`.

Manual selection uses `list_camera_images({ device })`, which returns
`Array<{ folder: string; name: string }>`, followed by
`import_selected_camera_images({ device, destination, images, onProgress })`.
`images` contains the exact folder/name pairs selected from the inventory. This
command shares Auto's progress and result contracts, but counts and downloads
only the selected images. It re-enumerates the selected camera before writing,
rejects empty or stale/unknown selections, and deduplicates repeated pairs.
An invalid selection never falls back to importing all images. The frontend
keeps different folders/cards separate even when filenames are identical.

Arguments (Tauri JavaScript names):

```ts
{
  device: { bus, address, vendorId, productId },
  destination, // Existing directory selected using the native folder dialog.
  onProgress,  // new Channel<ImportProgress>(); set onmessage before invoke.
}
```

Progress payload:

```ts
interface ImportProgress {
  total: number | null
  processed: number
  imported: number
  failed: number
  currentFile: string | null
}
```

`total: null` means camera enumeration is in progress. Once the tree is fully
enumerated, `total` is the number of supported images. The backend sends a
message before each download and after each success/failure. `processed` equals
`imported + failed`; remaining images are `total - processed`. A completed count
does not imply that every image succeeded. `currentFile` is null between files
and at completion. An empty camera sends `total: 0`. Count progress is per image,
not per byte. IPC delivery failures do not interrupt a file transfer.

Successful command result:

```ts
interface CameraImportResult {
  folderPath: string
  total: number
  imported: number
  failed: number
  failures: Array<{ folder: string; name: string; error: string }>
}
```

The count is `imported`, not `numberImported`. Each file failure is included in
the result, while other files continue. Opening/enumeration/destination errors
reject the command before downloading any images. Display the command rejection
as an error even if the last progress message still said enumeration.

## Manual-selection thumbnails

`get_camera_thumbnails({ device, images })` accepts one to four `{ folder, name }`
pairs and returns `{ folder, name, dataUrl: string | null }[]`. One USB session
serves each batch. Only libgphoto2's `GP_FILE_TYPE_PREVIEW` is requested, including
for RAW files; unavailable previews never fall back to downloading originals.
Unsafe camera paths and unsupported objects are rejected before opening a
session. Each native preview buffer is capped at 8 MiB. JPEG decoding has size
and allocation limits, applies available orientation metadata and produces a
JPEG of at most 240 pixels per side by default. The optional `maxDimension`
argument accepts 120–1280 pixels; the manual carousel requests 1280 and does not
upscale a smaller camera-provided preview. Unsupported/corrupt previews return
null. The camera's preview resolution determines the available detail; originals
are still only downloaded when the user imports them.

The manual carousel shows one large image with a checkbox, filename, folder and
position counter. Arrows, keyboard navigation, swipes and a numeric index let
users browse while preserving selection; search and select-all operate on the
filtered inventory. Only the active image and its immediate neighbors are
prefetched. Large previews use a 12-entry in-memory cache; the small-thumbnail
mode retains its 150-entry limit. A new camera inventory or resolution gets a fresh cache, so
identical filenames or reused USB addresses do not reuse another session's
photos. Navigating away or closing selection stops subsequent batches. Before
importing or accessing the camera inventory, it pauses previews and waits for
the active small batch to release USB. Selection remains available without a
preview. The images use data URLs, with no thumbnail files stored on disk and
no additional filesystem/asset scope grants.

Each nonempty import creates a new `CosmicLights-Import-<timestamp>-<suffix>`
folder, granted to both the filesystem and asset scopes. The camera tree is
flattened and filenames receive numeric prefixes to preserve duplicate names
from different folders/cards. Original camera files are not changed or deleted.
Return `folderPath` can be passed to the existing `photoLibrary.openPath`.
If no compatible photos exist, no directory is created, and `folderPath` is the
selected destination. If every transfer fails, the new folder is empty and the
result still reports all failures; do not treat it as a successful image import.

Formats match `src/components/canvas/rawFormats.ts`: JPEG/JPG, ARW, CR2, CR3,
NEF, DNG, RAF, ORF, RW2. RAW+JPEG pairs are downloaded as independent files;
videos and unsupported image formats are skipped. Discovery has bounded folder
depth/count and image count, and rejects unsafe remote path components.

The adapter uses the public libgphoto2 C API, loaded at runtime. It streams each
original to an exclusive temporary file descriptor, flushes it, then publishes
it atomically without replacing existing files. Failed downloads are cleaned up;
completed photos are preserved. An application/process crash can leave a hidden
`.cosmic-import-*.part` file in that import's folder. There is no cancellation or
deduplication between separate import sessions in this version.

Linux/macOS require the libgphoto2 runtime, USB backend and camera drivers.
Development headers and the `gphoto2` executable are not required. The exact
selected USB port is set before initializing the camera and verified afterward;
VID/PID and bus/address are checked before and after session initialization.
Discovery and import share a mutex to avoid competing PTP sessions. Missing
libraries, USB permissions, and busy/disconnected devices return errors. macOS
requires runtime libraries discoverable by its dynamic loader; that platform has
not been tested here. Windows currently returns an explicit unsupported-platform
error; WPD/iOS/MTP-specific adapters are not included in this camera transfer.

Verification:

```sh
cargo check --offline
cargo test --offline --lib camera_importer
cargo test --offline --lib camera_importer::gphoto::tests::installed_runtime_loads_public_api_and_allocates_handles -- --ignored
```

The last check requires installed runtime libraries and does not open a camera.
The coordinator tests use a mock camera with real temporary destination files to
exercise recursion, repeated names, partial failures, exclusive publication,
unsafe paths, empty imports, scope-grant failure and progress serialization.
Physical transfers must be checked separately with an accessible camera.

### Delete an original

`delete_camera_image({ device, folder, name })` permanently deletes one supported
photo using libgphoto2 on Linux/macOS. The caller must obtain explicit confirmation.
The command validates the path, locks USB access, revalidates the selected device
after opening the session, and checks that the file still exists. Native failures
(including protected files) are returned to the caller. No local files are removed.
