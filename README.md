# Cosmic-Lights-Desktop

Desktop version for RAW picture editor.

## Development

```bash
pnpm install
pnpm tauri dev
```

## Build

```bash
pnpm tauri build
```

Pushing to `main` or a tag like `v0.1.0` runs the release workflow in
`.github/workflows/build.yml`, which produces installers for Linux, Windows and
macOS (ARM64 and Intel).

User-created presets are stored as JSON files in the app data directory, under
`presets/`.
