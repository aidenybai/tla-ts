---
"tla": patch
---

Accept a step such as `UNCHANGED Val` or `Val' = 1` in an instantiated module when `Val` is a definition that stands for a variable, also in an instance with parameters, or that puts a variable and a constant in one tuple. tla-ts reported an undefined identifier there.
