#!/bin/sh
# Builds the page of variants into public/lab.html.
cd "$(dirname "$0")/../.." || exit 1
../../node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild/bin/esbuild src/lab/main.ts --bundle --minify --format=esm --target=es2022 --alias:@=./src --log-level=warning --outfile=/tmp/maze-lab.js &&
  python3 -c "
page = open('src/lab/page.html').read()
code = open('/tmp/maze-lab.js').read().replace('</script', '<\\\\/script')
open('public/lab.html', 'w').write(page.replace('/*SCRIPT*/', code))"
