---
"tla": patch
---

Finishes the check of a mounted React component that needs more than 10 events in a row, such as a stepper from 0 to 30. Past 10 events, tla-ts now stops only at more than 2,000 distinct states, 10,000 generated states or 200 events. The message names the limit that it reached.
