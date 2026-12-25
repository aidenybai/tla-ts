---
"tla": patch
---

The CLI now also runs as one executable that `bun build --compile` makes. It finds its library files inside the executable, and checks several programs without passing itself a script path.
