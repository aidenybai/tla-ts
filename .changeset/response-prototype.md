---
"tla": patch
---

Lets a program read the methods of `http.ServerResponse.prototype`, and use `instanceof` with a class of `fs`, `net`, `http` and the other modules that read the host. `compression` does both, so it stopped before it ran. It now compresses a response object that the program provides. Calling one of these methods, or creating a `ServerResponse`, still stops. Two names that are one function in Node, such as `net.connect` and `net.createConnection`, are now equal.
