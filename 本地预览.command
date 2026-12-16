#!/bin/zsh
cd "${0:A:h}" || exit 1
export WORKORDER_HOST=127.0.0.1 PORT=3001
echo "本地预览 http://127.0.0.1:3001/ （按 Control+C 停止）"
exec "${commands[node]:-/Applications/ChatGPT.app/Contents/Resources/node}" server.js
