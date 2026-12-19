@echo off
setlocal
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" if exist "%~dp0windows-arm64\nibelle.exe" goto arm64
"%~dp0windows-x64\nibelle.exe" %*
exit /b %errorlevel%
:arm64
"%~dp0windows-arm64\nibelle.exe" %*
exit /b %errorlevel%
