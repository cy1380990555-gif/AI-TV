#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "未找到 Node.js，请先安装 Node.js 18 或更新版本。"
  exit 1
fi
echo "流光启动中… 打开 http://localhost:${PORT:-3000}"
node server.js
