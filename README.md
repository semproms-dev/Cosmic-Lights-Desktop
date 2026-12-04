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

## Installing the macOS build (Apple Silicon)

The CI DMG builds are **unsigned and not notarized** (no Apple Developer ID
certificate is configured). macOS Gatekeeper therefore blocks it with a message
like *"Cosmic Lights.app cannot be opened because it may be unsafe / cannot be
verified"*. This is expected, not a bug in the ARM binary. To open it:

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

User-created presets are stored as JSON files in the app data directory, under
`presets/`.
