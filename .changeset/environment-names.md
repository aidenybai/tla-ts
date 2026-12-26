---
"tla": patch
---

Check programs that use the `debug` package. A program can now list the names in `process.env`, copy it with a spread and read a variable's property descriptor. `tty.isatty` answers for the three standard streams. Writing to `process.env` still stops the check.
