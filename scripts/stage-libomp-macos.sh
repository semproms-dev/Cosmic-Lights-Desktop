#!/usr/bin/env bash
set -euo pipefail

mode="${1:-all}"
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
project_dir="$(cd "$script_dir/../src-tauri" && pwd)"
resources_dir="$project_dir/resources"
mkdir -p "$resources_dir"

if [[ "$mode" != "--patch-only" ]]; then
  prefix="${LIBOMP_PREFIX:-}"
  if [[ -z "$prefix" ]]; then
    prefix="$(brew --prefix libomp 2>/dev/null || true)"
  fi
  if [[ -z "$prefix" || ! -f "$prefix/lib/libomp.dylib" ]]; then
    echo "error: libomp.dylib not found; run brew install libomp or set LIBOMP_PREFIX" >&2
    exit 1
  fi
  # An earlier run may have left this destination read-only.
  if [[ -e "$resources_dir/libomp.dylib" ]]; then
    chmod u+w "$resources_dir/libomp.dylib"
  fi
  cp "$prefix/lib/libomp.dylib" "$resources_dir/libomp.dylib"
  install_name_tool -id @rpath/libomp.dylib "$resources_dir/libomp.dylib"
  # Homebrew ships libomp read-only; Tauri must be able to clear its xattrs.
  chmod u+rw "$resources_dir/libomp.dylib"
fi

if [[ "$mode" == "--stage-only" ]]; then
  exit 0
fi
if [[ ! -s "$resources_dir/libomp.dylib" ]]; then
  echo "error: staged library missing at $resources_dir/libomp.dylib" >&2
  exit 1
fi

triple="${TAURI_ENV_TARGET_TRIPLE:-}"
if [[ -z "$triple" ]]; then
  echo "error: TAURI_ENV_TARGET_TRIPLE is missing; run this from Tauri beforeBundleCommand" >&2
  exit 1
fi
binary="$project_dir/target/$triple/release/cosmiclights"
if [[ ! -f "$binary" ]]; then
  echo "error: built executable not found: $binary" >&2
  exit 1
fi

old_install_name="$(otool -L "$binary" | awk "/libomp\.dylib/ { print \$1; exit }")"
if [[ -z "$old_install_name" ]]; then
  echo "error: executable does not link libomp.dylib" >&2
  exit 1
fi
new_install_name="@executable_path/../Frameworks/libomp.dylib"
if [[ "$old_install_name" != "$new_install_name" ]]; then
  install_name_tool -change "$old_install_name" "$new_install_name" "$binary"
fi
resolved_install_name="$(otool -L "$binary" | awk "/libomp\.dylib/ { print \$1; exit }")"
if [[ "$resolved_install_name" != "$new_install_name" ]]; then
  echo "error: executable still references $resolved_install_name instead of $new_install_name" >&2
  exit 1
fi
