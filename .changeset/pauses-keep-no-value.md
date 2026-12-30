---
"tla": patch
---

Check fewer states where an `async` function or a generator waits. The state no longer keeps the value of the statement before an `await` or a `yield`, such as the result of `count += 1`, because no program can read it. Two states that differed only in that value are now one state.
