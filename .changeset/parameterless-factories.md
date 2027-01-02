---
"tla": patch
---

Calls a function with every imported factory for its parameter's type that takes no parameters, such as `makeLarge()`. tla-ts used only the factories of the first import that covers the type, so the order of the imports could decide whether the check found an error. A file's own factories still come first: if they cover the type, tla-ts uses only them. A function that would then get more than 10,000 argument lists or smaller values keeps the factories it had before.
