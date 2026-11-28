@echo off
title ATLAS - servidor (recorridos a Cortex)
cd /d "%~dp0"
echo ATLAS: recibe los recorridos del movil y los guarda en Cortex\Recorridos.
echo Deja esta ventana abierta (o minimizada). Para cerrar, Ctrl+C.
echo.
node servidor\servidor.mjs
pause
