---
"tla": patch
---

Models run faster when a function takes an item off a list and stores it, such as `const job = queue.shift(); if (job) done.push(job)`, or uses the result of a helper that changes the state. A job queue with 3,085 states takes 1.8 s of CPU time instead of 6.6 s.
