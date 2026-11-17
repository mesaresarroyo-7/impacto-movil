@echo off
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1"
if errorlevel 1 (
  echo.
  echo No se pudo iniciar Impacto Movil. Revise el mensaje anterior.
  pause
)
