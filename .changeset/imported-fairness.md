---
"tla": patch
---

`TLA.fair` and `TLA.strongFair` work on an action that the checked file re-exports, and on an action that `TLA.contract` wraps. `tla` used to ignore them there and report a run that never calls the action.
