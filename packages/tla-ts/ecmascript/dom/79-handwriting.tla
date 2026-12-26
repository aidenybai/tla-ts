\* Handwriting Recognition API. The host has no recognizer.
Navigator_queryHandwritingRecognizer(s, this, a) == DeviceAnswer(s, Null)
Navigator_createHandwritingRecognizer(s, this, a) == DeviceRefused(s, "NotSupportedError")
HandwritingStroke_new(s, this, a) == Ok(SetSlots(s, this, [points |-> <<>>]), this)
HandwritingStroke_addPoint(s, this, a) == Ok(SetSlots(s, this, [points |-> Append(O(s, this).slots.points, a[1])]), Undefined)
HandwritingStroke_getPoints(s, this, a) ==
  LET made == TypedEach(s, O(s, this).slots.points, LAMBDA t, point : WebOfDictionary(t, "HandwritingPoint", point)) IN CreateArrayFromList(made.s, made.v)
HandwritingStroke_clear(s, this, a) == Ok(SetSlots(s, this, [points |-> <<>>]), Undefined)
