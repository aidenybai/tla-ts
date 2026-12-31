// not yet: v8, spidermonkey, javascriptcore
// With Temporal, a formatter keeps the name of a time zone that it was given, in the letters of the time zone database (`sec-createdatetimeformat` of the
// proposal). ECMA-402 §11.1.2 alone takes the primary name of the zone. The profile of test262 has no `Intl`.
const zone = (timeZone) => new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone;
log(zone('asia/calcutta'), zone('Asia/Kolkata'), zone('Etc/UTC'), zone('US/Pacific'));
log(new Temporal.ZonedDateTime(0n, 'asia/calcutta').timeZoneId);
/* v8:
"Asia/Calcutta" "Asia/Calcutta" "UTC" "America/Los_Angeles"
"Asia/Calcutta"
spidermonkey:
"Asia/Kolkata" "Asia/Kolkata" "UTC" "America/Los_Angeles"
"Asia/Calcutta"
javascriptcore:
"Asia/Calcutta" "Asia/Kolkata" "Etc/UTC" "US/Pacific"
"Asia/Calcutta"
test262:
throws ReferenceError
*/
