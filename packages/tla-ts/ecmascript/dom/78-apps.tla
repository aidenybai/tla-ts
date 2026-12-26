\* Window Controls Overlay. The host shows no web app without a title bar, so the overlay is never there.
Navigator_get_windowControlsOverlay(s, this) == WebSame(s, this, "overlay", "WindowControlsOverlay", DeviceTarget)
WindowControlsOverlay_get_visible(s, this) == Ok(s, False)
WindowControlsOverlay_getTitlebarAreaRect(s, this, a) == GeometryMake(s, "DOMRect", [x |-> IntV(0), y |-> IntV(0), width |-> IntV(0), height |-> IntV(0)])

\* Web App Launch Handler API. No web app is installed on the host, so no launch calls a page's consumer.
Window_get_launchQueue(s, this) == WebSame(s, WebPageAt(s, WebPageOf(s, this)).document, "launches", "LaunchQueue", <<>>)
LaunchQueue_setConsumer(s, this, a) == Ok(s, Undefined)

\* Digital Goods API. The host has no service provider.
Window_getDigitalGoodsService(s, this, a) ==
  LET id == WebPageOf(s, this)
      top == WebTopPage(s, id)
  IN IF id = 0 THEN WebRejectedWith(s, "InvalidStateError") ELSE IF ~WebIsActive(s, WebPageAt(s, id).document) THEN WebRejectedWith(s, "InvalidStateError")
     ELSE IF ~NavSameOrigin(NavOriginAt(s, id), NavOriginAt(s, top)) \/ ~PolicyAllows(s, id, N("payment")) THEN WebRejectedWith(s, "NotAllowedError")
     ELSE IF a[1].value = <<>> THEN LET error == StreamTypeError(s) IN WebRejected(error.s, error.v) ELSE WebRejectedWith(s, "OperationError")
