---
"tla": patch
---

Under Bun, the CLI now holds and orders everything it prints, as it does under Node. Bun's `console.log` writes past `process.stdout.write`, so output that the CLI meant to hold back was printed at once.
