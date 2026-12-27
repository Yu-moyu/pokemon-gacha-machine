@echo off
chcp 65001 >nul
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  echo [提示] 没有找到 python.exe。
  echo        请先安装 Python 3，安装时务必勾选 "Add python.exe to PATH"。
  pause
  exit /b 1
)

echo [扭蛋机] 正在启动本地服务：http://localhost:8080
echo [扭蛋机] 浏览器会在 2 秒后自动打开；要停止服务按 Ctrl+C。
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:8080/index.html'"
python serve.py 8080

echo.
echo [扭蛋机] 服务已停止。
pause >nul
