---
"tla": patch
---

`check({ ...spec, trace })` and `npx tla <file> --trace <path>` check whether a spec allows the states that real code recorded. They name the first step that the spec doesn't allow, and the CLI then exits with 15.
