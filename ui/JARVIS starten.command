#!/bin/bash
# Doppelklick im Finder startet JARVIS (3 Fenster).
cd "$(dirname "$0")"
echo "Prüfe Pakete …"
npm install --no-audit --no-fund
npm start
