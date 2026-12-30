---
"tla": patch
---

`prove()` could store a false proof in its cache after an error ended the run, and report that claim as proved on the next run. It now stores nothing for the obligations that come after such an error. The first run after this update checks every stored proof again.
