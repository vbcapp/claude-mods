#!/bin/sh
# 把本機正在用的 mod（~/.claude/mods）同步成公開版，並套上公開版專屬的修改。
# 用法：sh scripts/同步公開版.sh        （之後自己 git diff 檢查、跑測試、再提交推送）
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC="$HOME/.claude/mods"
for m in made-files session-hub; do
  # docs、README 是公開版自己的，不從本機蓋掉
  rsync -a --delete --exclude node_modules --exclude .DS_Store --exclude docs --exclude README.md \
    --exclude hooks/pixel-assets.ts "$SRC/$m/" "$ROOT/$m/"
done
# session-hub：LimeZu 付費素材不可散布，換成空的替代檔
cp "$ROOT/scripts/公開版_pixel-assets.ts" "$ROOT/session-hub/hooks/pixel-assets.ts"
# made-files：拿掉作者自己的網域（只對作者有用）
sed -i '' -e 's/|vibes\\\\\.com\\\\\.tw)/)/' -e 's/(?:github\\\.io|vibes\\\.com\\\.tw)/(?:github\\.io)/' "$ROOT/made-files/hooks/sites.ts"
if grep -q 'vibes' "$ROOT/made-files/hooks/sites.ts"; then echo '⚠ sites.ts 還有 vibes 網域，請手動檢查'; exit 1; fi
echo '同步完成：請跑 claude plugin test made-files、claude plugin test session-hub 再提交'
