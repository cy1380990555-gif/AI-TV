@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js，请先安装 Node.js 18 或更新版本。
  pause
  exit /b 1
)
echo 流光启动中... 打开 http://localhost:3000
node server.js
pause
