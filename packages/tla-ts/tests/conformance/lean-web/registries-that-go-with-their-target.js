// A target can go in all of its registries. Nothing leads to two of these any more, and whether they still call back is open:
// “Implementations may omit FinalizationRegistry callbacks for any reason, e.g., if the FinalizationRegistry itself becomes
// dead” (§9.9.3).
var seen = [], registries = [0, 1].map((k) => new FinalizationRegistry((held) => { seen.push(held); }));
{
  const object = {};
  registries.forEach((registry, k) => registry.register(object, `kept ${k}`));
  [0, 1].forEach((k) => new FinalizationRegistry((held) => { seen.push(held); }).register(object, `gone ${k}`));
}
// later
$262.gc();
// later
log(seen.sort().join());
/* all:
"kept 0,kept 1"
*/
