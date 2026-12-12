#!/bin/sh
# 重放 Burp / curl 保存的原始请求（挑战层目标常用：先登录态再发业务包）
# 用法: ./examples/replay-raw-request.sh request.txt [scheme]
set -e
CFFETCH="$(dirname "$0")/../bin/cffetch"
REQ="${1:?用法: $0 <raw请求文件>}"
SCHEME="${2:-https}"

"$CFFETCH" fetch --request "$REQ" --scheme "$SCHEME" --pretty --shot --evidence ./.cffetch/cases
