// not yet: v8
// A duration has each of its units once, the larger ones first (sec-temporal-iso8601grammar of the proposal). V8 takes a unit twice, and the last one
// says how many there are. It refuses a larger unit behind a smaller one, as the text does.
const read = (text) => { try { return Temporal.Duration.from(text).toString(); } catch (e) { return e.name === "RangeError" ? "-" : e.name; } };
log(["P1Y2Y", "P1M2M", "P1W2W", "P1D2D", "PT1H2H", "PT1M2M", "PT1S2S"].map(read).join(" "));
log(["P1Y1Y1Y", "P1Y2M2M", "PT1H2M2M", "PT1H2S2S", "P1Y2M3Y", "PT1M2H", "P1D2W", "P1Y2M"].map(read).join(" "));
/* v8:
"P2Y P2M P2W P2D PT2H PT2M PT2S"
"P1Y P1Y2M PT1H2M PT1H2S - - - P1Y2M"
spidermonkey, javascriptcore, test262:
"- - - - - - -"
"- - - - - - - P1Y2M"
*/
