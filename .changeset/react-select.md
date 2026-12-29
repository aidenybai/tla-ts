---
"tla": patch
---

Checks React components that render a `<select>`. Every such check used to stop at `HTMLSelectElement.multiple`. A user now picks each option that isn't disabled. A `<select>` with `multiple` or `size` still stops the check by name.
