---
"tla": patch
---

Read the right variable where a function declares a name that the file also declares. A step that used its own variable or function before the line that declares it could read the file's one instead, which gave a wrong answer.
