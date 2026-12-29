#!/bin/bash
# Crea lo zip per Windows con Node incluso, verificandone l'impronta ufficiale.
set -euo pipefail
cd "$(dirname "$0")"
V=v22.24.0; SHA=f691be7921d1e32d13307f3ed4ef16958d2ea36b69586c5a51043cbd220ca825
rm -rf build/Gestionale build/Gestionale-Windows.zip; mkdir -p build/Gestionale
[ -f build/node.exe ] || curl -fsSL -o build/node.exe "https://nodejs.org/dist/$V/win-x64/node.exe"
echo "$SHA  build/node.exe" | sha256sum -c -
cp -r build/node.exe server.js db.js seed.js stampa.js importa.js sito.js stampa-windows.ps1 Avvia.bat package.json public build/Gestionale/
sed 's/$/\r/' LEGGIMI.txt > build/Gestionale/LEGGIMI.txt
cp -r sito-web "build/Gestionale/Da caricare sul sito"
(cd build && zip -qr Gestionale-Windows.zip Gestionale)
ls -lh build/Gestionale-Windows.zip
