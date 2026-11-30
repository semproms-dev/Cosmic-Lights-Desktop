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

To build a Windows installer locally, stage the same DLLs with:

```powershell
$redist = "$env:VCToolsRedistDir"
$dest = "src-tauri/resources/vcrt"
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item "$redist\x64\Microsoft.VC*.CRT\*.dll" $dest -Force
Copy-Item "$redist\x64\Microsoft.VC*.OpenMP\*.dll" $dest -Force
```
