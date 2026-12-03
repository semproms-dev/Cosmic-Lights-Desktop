#!/usr/bin/env bash
set -euo pipefail

if [[ "${TAURI_ENV_PLATFORM:-}" != "macos" ]]; then
  exit 0
fi

prefix="${LIBOMP_PREFIX:-}"
if [[ -z "$prefix" ]]; then
  prefix="$(brew --prefix libomp 2>/dev/null || true)"
fi
if [[ -z "$prefix" || ! -f "$prefix/lib/libomp.dylib" ]]; then
  echo "error: libomp.dylib not found; run 'brew install libomp' or set LIBOMP_PREFIX" >&2
  exit 1
fi

resources_dir="$(cd "$(dirname "$0")/../src-tauri" && pwd)/resources"
mkdir -p "$resources_dir"
cp "$prefix/lib/libomp.dylib" "$resources_dir/libomp.dylib"
install_name_tool -id @rpath/libomp.dylib "$resources_dir/libomp.dylib"
install_name="$(otool -D "$resources_dir/libomp.dylib" | sed -n '2p')"
if [[ "$install_name" != "@rpath/libomp.dylib" ]]; then
  echo "error: unexpected libomp install name: $install_name" >&2
  exit 1
fi
