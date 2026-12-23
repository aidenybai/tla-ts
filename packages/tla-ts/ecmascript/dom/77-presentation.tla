\* Presentation API, on a host without a second display.
Navigator_get_presentation(s, this) == WebSame(s, this, "presentation", "Presentation", [defaultRequest |-> Null, receiver |-> Null])
WebSlots_Presentation == {"defaultRequest", "receiver"}
Presentation_set_defaultRequest(s, this, v) == Ok(SetSlots(s, this, [defaultRequest |-> v]), Undefined)
PresentationRequest_new(s, this, a) ==
  LET given == IF "items" \in DOMAIN a[1] THEN a[1].items ELSE <<a[1]>>
      urls == [i \in DOMAIN given |-> WebEncodingParse(s, WebPage(s).document, given[i].value)]
      kept == SelectSeq(urls, LAMBDA one : NetIsHttp(one.url))
  IN CASE "presentation" \in WebPage(s).flags -> WebThrow(s, "SecurityError")
       [] given = <<>> -> WebThrow(s, "NotSupportedError")
       [] \E i \in DOMAIN urls : ~urls[i].ok -> WebThrow(s, "SyntaxError")
       [] kept = <<>> -> WebThrow(s, "NotSupportedError")
       [] \E i \in DOMAIN kept : ~NetIsSafeOrigin(kept[i].url) -> WebThrow(s, "SecurityError")
       [] OTHER -> Ok(SetSlots(s, this, [realm |-> s.realmId]), this)
PresentationRequest_start(s, this, a) ==
  LET id == WebHomeOf(s, this)
      top == WebTopPage(s, id)
      pending == WebPageAt(s, top).presenting
      asked == DeviceRefused(s, "NotFoundError")
  IN CASE ~UserIsActive(s, id) -> LockRefused(s, "InvalidAccessError")
       [] (IF pending = Absent THEN FALSE ELSE StreamIsPending(s, pending)) -> LockRefused(s, "OperationError")
       [] OTHER -> Ok(SetWebPageAt(asked.s, top, [presenting |-> Val(asked)]), Val(asked))
PresentationRequest_reconnect(s, this, a) == DeviceRefused(s, "NotFoundError")
PresentationRequest_getAvailability(s, this, a) ==
  LET same == WebSame(s, this, "availability", "PresentationAvailability", DeviceTarget @@ [value |-> False]) IN DeviceAnswer(same.s, Val(same))
WebSlots_PresentationAvailability == {"value"}
