@echo off
title Khaliduo read-only sync inspection
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0inspect-sync-backlog.ps1" -Summary
echo.
echo This inspection does not upload, delete or repair work records.
echo Copy the KH_SYNC result line into the chat.
pause
