@echo off
title Clear Ollama VRAM
echo Unloading Ollama models...
echo.
for /f "skip=1 tokens=1" %%m in ('ollama ps') do (
    echo Unloading: %%m
    ollama stop %%m
)
timeout /t 2 /nobreak >nul
echo.
echo Loaded models:
ollama ps
echo.
echo GPU memory used, total:
nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader
echo.
pause
