---
"tla": patch
---

Read a class that a Node module shares with the global object as the same object, as Node does. `require("node:buffer").Blob === Blob` was false before, and so were `File`, `atob`, `btoa`, `util.TextDecoder` and `crypto.webcrypto`. `node:url` and other modules also keep Node's own class after a program replaces the global.
