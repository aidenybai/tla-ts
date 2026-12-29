---
"tla": patch
---

No longer clicks an element inside a disabled button or select of a React component. In a browser such a click reaches no handler, not even one around the button. A disabled `fieldset` itself now gets clicks, as in a browser.
