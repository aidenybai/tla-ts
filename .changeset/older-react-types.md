---
"tla": patch
---

Mounts the React components of a project whose `@types/react` is older than 18.2.6 in a file that needs those types, such as one that imports `MouseEvent`. tla-ts called them as plain functions, so a check could pass though a click throws.
