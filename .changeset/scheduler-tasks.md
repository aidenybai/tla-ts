---
"tla": patch
---

Ends the check of a React component when an exported function sets its state to an equal value outside an event. Before, each call made a new state, because React's scheduler gives each task a new number. A model that uses such a number itself now stops with an error.
