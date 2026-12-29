---
"tla": patch
---

A check of a React component now runs the listeners from `addEventListener` as a browser does. A listener with `once: true` runs once, one whose `signal` is aborted no longer runs, one added twice runs once for each event, and one that an earlier listener removes doesn't run. A listener can also be an object with `handleEvent`.
