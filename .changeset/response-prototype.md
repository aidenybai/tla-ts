---
"tla": patch
---

Lets a program read the methods of `http.ServerResponse.prototype`. `on-headers` does that when it loads, so `compression` stopped before it ran. It now compresses a response object that the program provides. Calling one of these methods, or creating a `ServerResponse`, still stops.
