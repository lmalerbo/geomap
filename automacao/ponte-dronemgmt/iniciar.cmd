@echo off
REM Ponte do DroneManagement (ver README.md). Fica rodando o tempo todo:
REM se o programa cair, volta sozinho em 10 segundos. Usa o certificado do
REM firewall da empresa (FortiGate) ja exportado pela automacao diaria.
REM
REM Enquanto roda, segura o arquivo laco.lock aberto. Uma segunda copia
REM nao consegue abri-lo e sai sozinha (nunca duas pontes ao mesmo tempo),
REM e o vigia.mjs sabe por ele que o laco esta vivo. Tudo sem PowerShell,
REM que e bloqueado no servidor geo.
title GeoMap - Ponte DroneManagement
cd /d "%~dp0"
set NODE_EXTRA_CA_CERTS=%~dp0..\vigiar-talhoes-limites\fortinet-ca.pem
2>nul (9>"%~dp0laco.lock" call :laco) || (
  echo Ja existe uma ponte rodando neste computador. Esta janela vai fechar.
  "%SystemRoot%System32	imeout.exe" /t 5 /nobreak >nul
)
exit /b

:laco
REM O bloco acima manda os erros pra nul (esconde o aviso da trava); aqui eles voltam pra janela.
node ponte.mjs 2>&1
echo Ponte parou. Reiniciando em 10 segundos...
"%SystemRoot%System32	imeout.exe" /t 10 /nobreak >nul
goto laco
