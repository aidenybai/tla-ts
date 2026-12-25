---
"tla": patch
---

Read a type that only a package in the project's `types` declares, such as `NodeJS.UncaughtExceptionOrigin`. tla-ts took some of these types as `any`, skipped the functions that take them, and could pass a broken invariant.
