---
"tla": patch
---

Writes the values of a trace file and of `IOSerialize` into one growing byte buffer. A check whose trace holds a large set runs faster: `InitStateBug` takes about 30% less time and uses less than half the memory.
