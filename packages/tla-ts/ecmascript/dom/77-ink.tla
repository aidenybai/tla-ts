\* Ink API. The host's compositor draws no trails, so a presenter only checks what it's told.
Navigator_get_ink(s, this) == WebSame(s, this, "ink", "Ink", [realm |-> WebHomeOf(s, this)])
WebSlots_DelegatedInkTrailPresenter == {"presentationArea"}
Ink_requestPresenter(s, this, a) ==
  LET area == a[1]["presentationArea"]
      isNear == IF area = Null THEN TRUE ELSE WebIsConnected(s, area) /\ O(s, area).slots.doc = WebPageAt(s, WebHomeOf(s, this)).document
      made == WebAlloc(s, "DelegatedInkTrailPresenter", [presentationArea |-> area, realm |-> WebHomeOf(s, this)])
  IN IF ~DeviceIsLive(s, WebHomeOf(s, this)) THEN WebRejectedWith(s, "InvalidStateError") ELSE IF ~isNear THEN WebRejectedWith(s, "NotAllowedError") ELSE DeviceAnswer(made.s, made.v)
DelegatedInkTrailPresenter_updateInkTrailStartPoint(s, this, a) ==
  IF ~O(s, a[1]).slots.isTrusted \/ WebHomeOf(s, a[1]) # WebHomeOf(s, this) THEN WebThrow(s, "NotAllowedError")
  ELSE IF ~NumLess(PosZero, a[2]["diameter"].value) THEN WebThrow(s, "NotSupportedError")
  ELSE IF CanvasColorOf(s, Null, a[2]["color"].value) = Absent THEN ThrowTypeError(s) ELSE Ok(s, Undefined)
