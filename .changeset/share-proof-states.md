---
"tla": patch
---

Proves that nothing reads an endless counter faster on several workers. The workers now also take the proof's states where fewer states than workers wait. A proof whose 7 states have 10,000 successors each took about two thirds of the time on 4 workers.
