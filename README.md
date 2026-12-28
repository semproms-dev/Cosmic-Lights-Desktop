# Cosmic Lights

Cosmic Lights is a photo editor designed to be intuitive and run smoothly on a wide range of devices. It combines local photo organisation, RAW processing, editing, and export in a desktop application.

![Cosmic Lights welcome screen](src/assets/Screenshot-welcome-developers.png)

A limited [web version](https://semproms-dev.github.io/Cosmic-Lights/) is also available in its [own repository](https://github.com/semproms-dev/Cosmic-Lights).

## The reasons behind this project

This is a project (like many other in computing history) that began partly as a hobby and partly as a necessity. 
One of the things that has motivated me the most in recent years has been the wildlife and nature photography. It started as something little, that I did only occasionally and has ended up being an activity that I do every time I have the chance to do it. That’s the part of the hobby. The necessity part is related to how deal with tons of pictures in RAW format in an easy way. 

I started (like most people) using Adobe Lightroom suite. And it has been a really great tool for me. Very powerful, easy to understand, user friendly... but it is difficult to use on a low-power computer. So I started to search for better alternatives. And I found them; There are great free software projects out there that have served me well over the past year. So, after seeing how these projects worked—and realizing that I’d recently needed features from each of them, (for astrophotography, for example) while also somewhat missing the visual aesthetic of Lightroom—I decided to take the plunge and program my own. After all, I’ve been working as a software engineer for years; could building a photo-editing application really be as difficult as it seems? It was, I can tell you without hesitation, but the path was also interesting.

## MCP server (AI chats)

The repository ships a **stdio MCP server** under `packages/mcp-server/`. It
lets MCP-compatible chat clients (Claude Desktop, Cursor, Windsurf and any
other client that launches stdio servers) inspect and edit the photo that is
open in a running Cosmic Lights instance.

```bash
pnpm install
pnpm mcp:build
```

Then point the client at the absolute path of
`packages/mcp-server/dist/index.js`. See
[`packages/mcp-server/README.md`](packages/mcp-server/README.md) for client
configuration, available tools and security notes.


## Downloads and installation

Visit [GitHub Releases](https://github.com/semproms-dev/Cosmic-Lights-Desktop/releases) for published downloads. The build workflow produces installers for Linux x64 (DEB, RPM and AppImage), Windows x64, and macOS on Apple Silicon and Intel. Minimum hardware and operating system versions have not yet been established; the image renderer requires WebGL 2.

The CI workflow uploads build artifacts to GitHub Actions; it does not automatically publish them to Releases. Availability on the Releases page depends on a release being published.

### Installing on macOS

The CI DMG builds are **unsigned and not notarized** (no Apple Developer ID
certificate is configured at the moment). macOS Gatekeeper therefore blocks it with a message
like *"Cosmic Lights.app cannot be opened because it may be unsafe / cannot be
verified"*. This is expected for unsigned builds. To open it:

1. Download and mount the DMG, then drag `Cosmic Lights.app` into `Applications`.
2. Right-click (or Ctrl-click) the app and choose **Open**. Confirm **Open** in
   the dialog. This registers a one-time exception for that exact copy.
3. Alternatively, go to **System Settings → Privacy & Security**, find the
   blocked app under *Security*, and click **Open Anyway**.

If you downloaded a `.dmg` from a browser, macOS may mark it with quarantine
attributes. You can remove them before opening:

```bash
xattr -d com.apple.quarantine ~/Downloads/CosmicLights_0.1.0_aarch64.dmg
```

To remove the warning entirely for distribution, the workflow needs an Apple
Developer ID certificate plus notarization credentials configured as GitHub
secrets (see the Tauri macOS signing guide); the unsigned build cannot be
notarized.

## Features

### Photo organisation

- Open JPEG and RAW photos: ARW, CR2, CR3, NEF, DNG, RAF, ORF, and RW2.
- Browse system folders and create, rename, or delete folders.
- Browse photos in a strip, search by name or tag, sort, and select multiple photos.
- Rate and tag photos, and see exposure details and edit status in thumbnails.
- Move photos to the app's trash, restore them, or permanently delete them. The trash retains editing settings and ratings.

### Editing

- Adjust exposure, contrast, highlights, blacks and whites, including automatic adjustments based on the histogram.
- Apply clarity, defog, texture, vignette and grain, and edit RGB and individual colour curves.
- Create subject, background, sky and object masks, as well as brush, linear and radial masks; use colour, luminance and depth controls. Masks can be inverted, duplicated, renamed and deleted.
- Crop, rotate and flip images, use composition guides, reduce RAW noise, and undo or redo edits.
- Use built-in presets or save, rename and delete your own.

### Export and metadata

- Export JPEG, PNG and WebP, adjusting quality where supported.
- Choose whether exported JPEG files include camera metadata and GPS location.
- View available EXIF information such as camera, lens, date and exposure settings.

### Interface and accessibility

- Choose light, dark or automatic themes, colour schemes, font sizes and panel positions.
- Use the multilingual interface, keyboard shortcuts and context-sensitive help.
- Adjust contrast, focus indicators and interface element sizes in accessibility settings.
- Follow the built-in user guide for examples of the editing workflow.

![Cosmic Lights user guide](src/assets/UserGuide.png)

## Privacy and local data

Cosmic Lights processes photos and runs segmentation on your device. The app does not upload photos, edits, metadata or preferences to an external service, and it does not include analytics or telemetry.

Preferences, ratings, tags and recent file locations are stored in local storage. Editing adjustments are saved in `.cosmiclights` sidecar files alongside photos. User presets and the app's trash are stored in its data directory; preview caches are stored in its cache directory. The operating system determines these directories.

The web version connects to its host to load the app and its assets. External websites are opened when the user selects their links.

## Development

Install Node.js, pnpm, Bun 1.3.5 or newer (for the bundled MCP executable), the Rust toolchain and the platform dependencies required by [Tauri 2](https://v2.tauri.app/start/prerequisites/). CI uses pnpm 11 and the current Node.js LTS release. On Linux, the build workflow lists the required GTK and WebKit packages; macOS builds use OpenMP (`brew install libomp`). See [the build workflow](.github/workflows/build.yml) for the platform-specific setup.

From this directory, install dependencies and start the desktop app:

```bash
pnpm install
pnpm tauri dev
```

Build installers with:

```bash
pnpm tauri build
```

Pushes to `main` and version tags run the installer workflow. Its artifacts are available from the corresponding GitHub Actions run.

## Contributing

Contributions are welcome:

1. Fork the repository and create a branch for your change.
2. Install dependencies and run the app using the instructions above.
3. Open a pull request describing the change and any relevant testing.

For larger changes, open an issue first to discuss the approach. When reporting a bug, include clear steps to reproduce it.

## Technology

| Technology | Purpose |
|---|---|
| React and TypeScript | Build the interface and editing logic. |
| Vite and pnpm | Develop and build the frontend and manage JavaScript dependencies. |
| Mantine | Provide interface components, themes and controls. |
| Tauri and Rust | Package the desktop app and implement native features and file operations. |
| WebGL 2 and GLSL | Process and render images with GPU shaders. |
| C and OpenMP | Implement native Non-Local Means denoising. |
| LibRaw (libraw-wasm) | Decode RAW photos in WebAssembly. |
| Transformers.js and ONNX Runtime Web | Run local subject, background and object segmentation models. |
| i18next and react-i18next | Manage translations. |
| Serde and serde_json | Serialize data for native operations and local storage. |

### Local segmentation models

Models run locally in a web worker, with assets bundled under `public/models/`.

| Model | Use |
|---|---|
| [ormbg ONNX](https://huggingface.co/onnx-community/ormbg-ONNX) | Default subject selection; the background mask is the inverse of the subject mask. |
| [U²-NetP ONNX](https://huggingface.co/nfa04/u2netp-onnx) | Subject and background selection in the Linux desktop build. |
| [SlimSAM 77 Uniform](https://huggingface.co/Xenova/slimsam-77-uniform) | Object selection using points or a box. |

Sky selection uses a pixel-based algorithm without a model.

### Denoising

The native C implementation of Non-Local Means denoising is based on [this paper](https://www.ipol.im/pub/art/2011/bcm_nlm/article.pdf) and uses OpenMP for parallel processing.

## License and third-party assets

Cosmic Lights is distributed under the [GNU Affero General Public License v3.0](LICENSE). Bundled models and runtime components have their own licenses and attribution requirements; see [model notices](public/models/NOTICE.txt) and the [Apache 2.0 license](public/models/LICENSE.txt).

## Tests

From this directory, using Node.js 24 and pnpm 11:

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm test:coverage
pnpm mcp:test
pnpm mcp:standalone
cargo test --manifest-path src-tauri/Cargo.toml
```

`pnpm test:watch` runs Vitest in interactive mode. Tests are located in
`tests/`: logic tests use Node, while UI tests use jsdom with React Testing Library.
`pnpm test:ui` runs only the UI tests. Tauri file access is mocked to avoid
modifying real photos. The HTML report is generated at `coverage/index.html`.
Coverage initially focuses on history, the reducer, geometry, rotation and
sidecars, preferences, Accessibility, and onboarding; it does not yet represent coverage of the entire application.

The `Tests` workflow runs type checks and coverage on pull requests and changes to `main`.
The mixer pixel tests run the production GLSL on OpenGL ES 3
using Python 3 and the system EGL/GLES libraries (software Mesa drivers also work).
If Python or a headless EGL context is unavailable, these tests are skipped with a
warning; GLSL compilation or rendering errors still fail the suite. They do not
replace a full WebGL test in the browser. Visual animations, AI models, and native
Rust commands still need additional integration tests.
