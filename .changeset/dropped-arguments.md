---
"tla": patch
---

Reports an error that an argument of a call throws where the function doesn't use that argument, such as `greet(user, user.address.city)` for a user without an address. Before, a model could pass without the error.
