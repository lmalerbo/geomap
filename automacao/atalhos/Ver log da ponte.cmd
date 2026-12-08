@echo off
REM Mostra as ultimas 40 linhas do log da ponte e fica acompanhando (tail -f).
REM Sem PowerShell (bloqueado no servidor geo): usa o Node.
chcp 65001 >nul
node "%~dp0..\ponte-dronemgmt\ver-log.mjs" "%~dp0..\ponte-dronemgmt\log.txt" 40
