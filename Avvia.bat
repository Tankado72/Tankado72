@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Gestionale - NON CHIUDERE DURANTE IL SERVIZIO
if exist node.exe (node.exe server.js) else (node server.js)
if errorlevel 1 pause
