---
"tla": patch
---

A check of a React component now lets React render between two listeners of one click, as a browser does. A menu that opens on a click and then adds a click listener to the document closes on that same click. Events that code sends, such as with `dispatchEvent`, still reach every listener first.
