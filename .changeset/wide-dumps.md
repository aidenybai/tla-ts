---
"tla": patch
---

Writes the states of `-dump` and `-dump dot` with fewer instructions. A check that dumps states with wide values takes less than half as many. With `-view`, a dump now ends with the number of a state whose `VIEW` fails, as in TLC.
