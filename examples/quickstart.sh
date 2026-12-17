#!/bin/sh
# open-cloudflare 快速上手：环境检查 → 只过挑战 → 直接取页面
# 用法: ./examples/quickstart.sh <目标URL>
set -e
OCF="$(dirname "$0")/../bin/open-cloudflare"
URL="${1:?用法: $0 <目标URL>}"

echo '== 1. 环境检查 =='
"$OCF" --check --pretty

echo '== 2. 只过挑战，看 cf_clearance 状态 =='
"$OCF" fetch --url "$URL" --solve-only --pretty

echo '== 3. 用浏览器通道取页面（挑战自动重试一次） =='
"$OCF" fetch --url "$URL" --pretty --evidence ./.open-cloudflare/cases
