---
"tla": patch
---

Keeps the object that an assignment such as `box[key] = await value` uses as its key while it waits. The check used to lose that object, and could write another object's name as the key.
