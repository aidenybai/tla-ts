// A host hook that returns no completion, and one that does (docs/spec-issues/host-hooks.md).
Promise.resolve(1).then((v) => log("job", v));
log(new Function("return 2")());
/* all:
2
"job" 1
*/
