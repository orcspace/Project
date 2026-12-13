; Windows 11 installer hook: check WSL2, which the Mini engine needs.
; Does not change anything by itself: it asks the user first.
!macro customInstall
  nsExec::ExecToStack 'wsl.exe --status'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_YESNO|MB_ICONQUESTION "Mini runs its Linux engine in WSL2, which is not turned on yet.$\r$\n$\r$\nTurn on WSL2 now? Windows will ask for administrator rights and may need a restart." IDNO skipwsl
      ExecShell "runas" "wsl.exe" "--install --no-distribution"
    skipwsl:
  ${EndIf}
!macroend
