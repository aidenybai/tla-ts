---
"tla": patch
---

Checks radio buttons that have a name in React components, and handlers that call `querySelectorAll` or read a field's `form`. A click on a radio button now unchecks the others in its group, and no longer runs `onChange` when the button is already checked.
