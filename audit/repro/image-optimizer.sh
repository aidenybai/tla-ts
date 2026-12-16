#!/usr/bin/env bash
# Whether the image optimizer forwards the caller's cookies, and how it caches.
# The pixel route records the Cookie header of whoever fetched it, so the
# optimizer's own fetch can be read back from outside.
#
# Usage: ./audit/repro/image-optimizer.sh [port]  (default 3212, needs a lab built after the pixel routes were added)
set -euo pipefail
PORT=${1:-3212}

echo "-- the caller sends a cookie the optimizer could forward"
curl -s -D- -o /dev/null -H 'Cookie: size=2' \
  "http://127.0.0.1:$PORT/_next/image?url=%2Fapi%2Fpixel&w=128&q=75" |
  grep -iE '^(HTTP|cache-control|vary|x-nextjs-cache|content-type)'

echo
echo "-- what the pixel route saw on the optimizer's fetch (last entry)"
curl -s "http://127.0.0.1:$PORT/api/pixel-log" |
  python3 -c 'import json,sys; print(json.load(sys.stdin)[-1])'
