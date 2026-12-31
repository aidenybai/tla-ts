// not yet: v8, spidermonkey, javascriptcore
// An implementation without rules for time zones has only UTC (§21.4.1.19), and Temporal has those that Date has. All three engines have the
// zones of the time zone database, with their other names.
const at = (zone) => { try { return Temporal.ZonedDateTime.from(`2020-07-01T12:00[${zone}]`).offset; } catch { return '-'; } };
log(at('UTC'), at('+05:30'));
log(at('Europe/Paris'), at('America/New_York'), at('Asia/Kathmandu'), at('US/Eastern'), at('GMT'), at('Etc/GMT+5'));
/* v8, spidermonkey, javascriptcore:
"+00:00" "+05:30"
"+02:00" "-04:00" "+05:45" "-04:00" "+00:00" "-05:00"
test262:
"+00:00" "+05:30"
"-" "-" "-" "-" "-" "-"
*/
