---
"tla": patch
---

React checks can find elements by selector. `closest`, `matches` and `querySelector` work on elements, `querySelector` works on the document, and `parentElement` is there too. A selector can name a tag, an id, classes and attributes, such as `button.preview[data-open="true"]`. A check stops with an error at any other selector (#2717).
