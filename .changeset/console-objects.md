---
"tla": patch
---

Runs `console.log` and the other methods of `console` that write, with objects and errors as arguments. Before, a check stopped where a program wrote an object. It still stops where Node runs the program's own code to format one, such as a custom inspect method.
