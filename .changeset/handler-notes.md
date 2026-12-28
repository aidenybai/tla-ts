---
"tla": patch
---

Names the handlers of a React component that tla-ts never calls, such as `onFocus` or `onKeyDown`. It fires only clicks, submits and changes, so a component whose `onFocus` handler throws passed without a line about that handler.
