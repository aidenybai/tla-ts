// mode: strict
// Two editors' corrections of ES2026 (docs/spec-issues): the conversion of the object can throw.
for (const compare of [(object) => true == object, (object) => object == false]) {
  try {
    compare({ [Symbol.toPrimitive]() { throw 'thrown'; } });
  } catch (error) {
    log(error);
  }
}
/* all:
"thrown"
"thrown"
*/
