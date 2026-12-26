#!/usr/bin/env bash
# Сборка процесса, который работает с файлами IDE → ide/bin/premier-ide. Нужен Go 1.25+ или Docker (он уже есть на
# сервере с облачным компьютером). После сборки перезапустите сервис: systemctl restart premier
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p bin
flags=(-trimpath -ldflags "-s -w" -o ../bin/premier-ide.new .)
if command -v go >/dev/null; then
  (cd helper && CGO_ENABLED=0 go build "${flags[@]}")
else
  docker run --rm -v "$PWD":/src -w /src/helper -e CGO_ENABLED=0 -e GOFLAGS=-buildvcs=false golang:1.27 go build "${flags[@]}"
fi
chmod 755 bin/premier-ide.new
mv -f bin/premier-ide.new bin/premier-ide # работающий процесс держит прежний файл и не мешает замене
echo "Готово: ide/bin/premier-ide"
