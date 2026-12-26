---
"tla": patch
---

Read an import again when it changes on disk while a run checks several files. A later file used the old import, so a broken invariant could pass.
