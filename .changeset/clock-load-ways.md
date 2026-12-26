---
"tla": patch
---

A program whose imports compare the host's clock many times as they load, such as one that imports all of `lodash-es`, can now be checked. The check takes each way that the comparisons can go, and merges the ways that end in the same state after each module.
