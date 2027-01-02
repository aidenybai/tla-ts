---
"tla": patch
---

Proves programs that build a text from a number that depends on the state, such as the message of an error: `throw new RangeError(`too big: ${value}`)`. `tla tlapm` refused the whole program before. It doesn't know what the text says, so a comparison such as `text === "v1"` can go either way, and code that reads the text, such as `text.length`, is still refused.
