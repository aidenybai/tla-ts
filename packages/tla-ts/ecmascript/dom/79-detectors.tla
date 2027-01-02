\* Shape Detection API and Text Detection API. The host has no detectors of its own, so an image that could be looked at is refused.
FaceDetector_new(s, this, a) == Ok(s, this)
BarcodeDetector_new(s, this, a) ==
  LET formats == WebFieldOr(a[1], "formats", Absent) IN IF formats = <<>> THEN ThrowTypeError(s) ELSE IF formats = Absent THEN Ok(s, this) ELSE IF SV("unknown") \in Range(formats) THEN ThrowTypeError(s) ELSE Ok(s, this)
TextDetector_new(s, this, a) == Ok(s, this)
FaceDetector_detect(s, this, a) == DetectIn(s, a[1])
BarcodeDetector_detect(s, this, a) == DetectIn(s, a[1])
TextDetector_detect(s, this, a) == DetectIn(s, a[1])
BarcodeDetector_getSupportedFormats(s, this, a) == DeviceList(s, <<>>)
TextDetector_availability(s, this, a) == DeviceAnswer(s, SV("unavailable"))
TextDetector_create(s, this, a) ==
  LET signal == WebFieldOr(a[1], "signal", Absent) IN IF signal = Absent THEN DeviceRefused(s, "NotSupportedError") ELSE IF WebIsAborted(s, signal) THEN WebRejected(s, O(s, signal).slots.reason) ELSE DeviceRefused(s, "NotSupportedError")
\* Checks the source of a detection (§2.1).
DetectIn(s, source) ==
  LET slots == Slots(s, source)
      usable == CanvasUsable(s, source, <<OneNum, OneNum>>)
      natural == ImageNatural(s, source)
      image == IF slots.iface = "HTMLImageElement" THEN ImageOf(s, source).current ELSE Absent
      IsNone(width, height) == width = 0 \/ height = 0
      isEmpty ==
        CASE slots.iface \in {"HTMLCanvasElement", "OffscreenCanvas"} -> IsNone(CanvasOf(s, source).image.width, CanvasOf(s, source).image.height)
          [] slots.iface = "HTMLImageElement" -> IF image.state = "broken" \/ image.data = Absent THEN FALSE ELSE NumIsZero(natural.width) \/ NumIsZero(natural.height)
          [] OTHER -> FALSE
  IN CASE slots.iface \in {"Blob", "File", "SVGImageElement"} -> DeviceRefused(s, "NotSupportedError")
       [] slots.iface = "ImageData" -> DeviceRefused(s, IF IsDetachedBuffer(s, StreamViewOf(s, slots.data).buffer) THEN "InvalidStateError" ELSE "NotSupportedError")
       [] isEmpty -> DeviceList(s, <<>>)
       [] IsAbrupt(usable) -> usable
       [] OTHER -> DeviceRefused(usable.s, IF Val(usable) = Absent THEN "InvalidStateError" ELSE IF Val(usable).isClean THEN "NotSupportedError" ELSE "SecurityError")
