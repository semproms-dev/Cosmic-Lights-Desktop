# Windows runtime resources

`/openmp` links the Microsoft OpenMP runtime dynamically (`vcomp140.dll`), so a
plain Windows install without the Visual C++ Redistributable cannot start the
app.

The Windows CI job copies the non-debug DLLs from the Visual Studio
`Microsoft.VC*.CRT` and `Microsoft.VC*.OpenMP` redist folders into
`resources/vcrt/` before `tauri build`. The NSIS hook in
`../windows/hooks.nsh` then copies them next to `cosmiclights.exe`, where the
Windows loader finds them without requiring admin rights or a system-wide
redistributable install.

To build a Windows installer locally, stage the same DLLs with the
"Stage Visual C++ runtime (Windows)" step from
`.github/workflows/build.yml`, or run this from the repository root:

```powershell
$msvcRoot = Split-Path ($env:VCToolsRedistDir.TrimEnd('\')) -Parent
$vcomp = Get-ChildItem $msvcRoot -Recurse -Filter vcomp140.dll -File |
  Where-Object { $_.FullName -match '\\x64\\' } |
  Select-Object -First 1
$x64Dir = $vcomp.Directory.Parent.FullName
$crt = Get-ChildItem $x64Dir -Directory -Filter "Microsoft.VC*.CRT" |
  Select-Object -First 1

$dest = "src-tauri/resources/vcrt"
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item (Join-Path $crt.FullName "*.dll") $dest -Force
Copy-Item (Join-Path $vcomp.Directory.FullName "*.dll") $dest -Force
```
