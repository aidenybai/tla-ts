---
"tla": patch
---

Reports the right direction for a counter that nothing reads where the counter isn't an integer below 2^30. `store.count++` from 3000000000 was reported to count down. A counter near 2^53, where `++` stops changing it, no longer ends the check early.
