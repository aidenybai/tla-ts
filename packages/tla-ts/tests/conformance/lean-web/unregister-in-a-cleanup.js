// A callback of a finalization registry can unregister the cells that are still to come (§9.12, §26.2.3.3).
var token = {}, calls = 0;
var registry = new FinalizationRegistry(() => {
  calls++;
  log(registry.unregister(token), registry.unregister(token));
});
for (let i = 0; i < 3; i++) registry.register({}, i, token);
// later
$262.gc();
// later
log(calls);
/* all:
true false
1
*/
