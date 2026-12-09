---
"tla": patch
---

Check TypeScript faster. An action's call and the jobs it queues run as one native hook, and `Function.prototype.apply`, `Map` and `Set` run natively, so three expansions of Effect.ts take about 15% less CPU. A canonical state reads fields by shape slot and copies unchanged slots in runs, and a page takes its new records in one write, which cuts Config.ts's page writes from 40 to 25 s of CPU. A check that launches no workers no longer builds the workers' plain record, which saves about 0.5 s on Brand.ts, and compiling a module skips empty constructor groups.
