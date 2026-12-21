@echo off
setlocal
cd /d "%~dp0"
set "RID=win-x64"
if /I "%~1"=="arm64" set "RID=win-arm64"
dotnet publish -c Release -r %RID% --self-contained false -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true
if errorlevel 1 (
  echo dotnet publish failed.
  exit /b 1
)
echo.
echo Output: bin\Release\net8.0-windows10.0.19041.0\%RID%\publish\DucaoNative.exe
echo Keep site.html next to the .exe.
