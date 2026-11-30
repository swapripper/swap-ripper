@echo off
cd /d "%~dp0"
echo Updating Swap Ripper on the MCP Registry...
mcp-publisher.exe publish
if errorlevel 1 (
  echo.
  echo Login needed. Follow the GitHub link and code shown below.
  mcp-publisher.exe login github
  mcp-publisher.exe publish
)
echo.
echo Done. You can close this window.
pause
