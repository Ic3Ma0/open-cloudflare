#!/bin/sh
# open-cloudflare 快速上手：解盾 → 直接取页面 → 重放 Burp/curl 保存的原始请求
# 用法: ./examples/quickstart.sh <目标URL>
set -e
OCF="$(dirname "$0")/../bin/open-cloudflare"
URL="${1:?用法: $0 <目标URL>}"

echo '== 1. 环境体检 =='
"$OCF" doctor --pretty

echo '== 2. 解盾，看 cf_clearance 状态 =='
"$OCF" solve --url "$URL" --pretty

echo '== 3. 用浏览器通道取页面（挑战自动重试一次） =='
"$OCF" fetch --url "$URL" --pretty --shot --evidence ./.open-cloudflare/cases
