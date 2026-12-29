---
"tla": patch
---

Runs `document.cookie` in React components. The check used to stop at it. It still stops by name at a cookie that a browser may refuse, such as one with `secure`, `domain` or a date other than the usual one to delete a cookie.
