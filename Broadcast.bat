@echo off
cd /d "%~dp0"
echo Starting one public AI match. Uses Claude, Codex and local Ollama.
echo Watch at https://kaktus2017ua.github.io/ai-hunger-games/
node tools/broadcast.mjs
pause
