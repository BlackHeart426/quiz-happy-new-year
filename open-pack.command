#!/bin/zsh
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
url=http://127.0.0.1:4180/
if curl -fsS "$url" 2>/dev/null | grep -q 'data-local-pack'; then
  open "$url"
  exit
fi
echo 'Оставьте окно открытым на время редактирования. Для остановки нажмите Ctrl+C.'
(sleep 1; open "$url") &
exec node pack-editor-server.mjs
