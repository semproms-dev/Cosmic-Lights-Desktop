; /openmp links vcomp140.dll dynamically. The VC++ runtime DLLs are bundled in
; resources/vcrt and copied next to the executable so the Windows loader finds
; them without requiring the system-wide VC++ Redistributable.
!macro NSIS_HOOK_POSTINSTALL
  ${If} ${FileExists} "$INSTDIR\resources\vcrt\vcomp140.dll"
    DetailPrint "Installing Visual C++ runtime..."
    CopyFiles /SILENT "$INSTDIR\resources\vcrt\*.dll" "$INSTDIR"
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Delete "$INSTDIR\vcomp140.dll"
  Delete "$INSTDIR\vcruntime140.dll"
  Delete "$INSTDIR\vcruntime140_1.dll"
  Delete "$INSTDIR\msvcp140.dll"
  Delete "$INSTDIR\msvcp140_1.dll"
  Delete "$INSTDIR\msvcp140_2.dll"
  Delete "$INSTDIR\msvcp140_atomic_wait.dll"
  Delete "$INSTDIR\msvcp140_codecvt_ids.dll"
  Delete "$INSTDIR\concrt140.dll"
  Delete "$INSTDIR\vccorlib140.dll"
!macroend
