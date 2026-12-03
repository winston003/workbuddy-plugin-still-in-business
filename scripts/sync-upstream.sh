#!/usr/bin/env bash
# 从上游 dsh-plugin-still-in-business 同步共享内核到本仓（单向：上游是唯一事实源）。
#
# 【规则】
# - 共享内核（browser/ mcp-app/ lib/ test/mcp-app.test.js PROVENANCE.md）只在上游改；
#   本仓只改发布层（README.md LICENSE NOTICE .codebuddy-plugin/ skills/ .github/）。
# - 手动同步：bash scripts/sync-upstream.sh [上游路径]（默认 ../dsh-plugin-still-in-business）
# - 自动同步：上游 push 后经 repository_dispatch 触发 .github/workflows/sync.yml。
set -euo pipefail
cd "$(dirname "$0")/.."

UP="${1:-$PWD/../dsh-plugin-still-in-business}"
if [ ! -d "$UP/.git" ]; then
  echo "[sync] 找不到上游仓库（$UP）。用法：scripts/sync-upstream.sh /path/to/dsh-plugin-still-in-business" >&2
  exit 1
fi
UP_HASH=$(git -C "$UP" rev-parse --short HEAD)
echo "[sync] 上游：$UP @$UP_HASH"

rsync -a --delete "$UP/browser/" browser/
rsync -a --delete "$UP/mcp-app/" mcp-app/
rsync -a --delete "$UP/lib/" lib/
cp "$UP/test/mcp-app.test.js" test/mcp-app.test.js
cp "$UP/browser/PROVENANCE.md" PROVENANCE.md

git add -A
if git diff --cached --quiet; then
  echo "[sync] 已是最新（上游 $UP_HASH），无改动。"
else
  git commit -m "chore(sync): 同步上游 dsh-plugin-still-in-business@$UP_HASH"
  echo "[sync] 已提交同步提交。push 由调用方决定（workflow 会自动 push）。"
fi
