\* The host's codec of video for WebCodecs, which is VP8. Its encoder keeps [last, quantizer, count]: the frame that others build on, the quantizer of the next frame and
\* how many frames came since a key frame. Its decoder keeps the memory of VpDecode, Empty before a key frame.
CoderIsShaped(config, most) == \A name \in {"width", "height", "codedWidth", "codedHeight"} \cap DOMAIN config : ~NumLess(NumFromInt(most), config[name].value)
\* The temporal layers of a mode of scalability, or 0 for a mode that the host doesn't know.
CoderLayers(config) == LET mode == config["scalabilityMode"].value IN IF "scalabilityMode" \notin DOMAIN config THEN 1 ELSE CASE mode = N("L1T1") -> 1 [] mode = N("L1T2") -> 2 [] mode = N("L1T3") -> 3 [] OTHER -> 0
CoderIsVideo(iface, config) ==
  LET codec == config["codec"].value IN
  IF codec # N("vp8") THEN FALSE ELSE IF iface = "VideoDecoder" THEN CoderIsShaped(config, 16383)
  ELSE CoderIsShaped(config, 8192) /\ CoderLayers(config) > 0 /\ config["alpha"].value = N("discard") /\ config["bitrateMode"].value # N("quantizer")
CoderVideo(iface) == IF iface = "VideoDecoder" THEN Empty ELSE [last |-> Absent, quantizer |-> 24, count |-> 0]

\* The planes Y, U and V of what a frame shows, each [width, height, bytes] with octets.
CoderPlanes(frame) ==
  LET format == frame.format
      planes == FramePlanes(format)
      depth == FrameDepth(format)
      isPaired == format = N("NV12")
      box == frame.box
      Plane(i) ==
        LET k == IF isPaired THEN IntegerMin(i, 2) ELSE i
            plane == planes[k]
            place == frame.resource.planes[k]
            width == FrameUp(box[3], plane.across)
            height == FrameUp(box[4], plane.down)
            Line(y) == BlockBytes(frame.resource.block, place.offset + (box[2] \div plane.down + y - 1) * place.stride + (box[1] \div plane.across) * plane.count, width * plane.count)
            Row(y) ==
              LET line == Line(y) IN
              IF plane.count = 1 THEN line ELSE IF isPaired THEN [x \in 1..width |-> line[2 * x - 3 + i]] \o <<>>
              ELSE [x \in 1..width |-> IntegerMin(255, (line[2 * x - 1] + 256 * line[2 * x] + 2 ^ (depth - 9)) \div 2 ^ (depth - 8))] \o <<>>
        IN [width |-> width, height |-> height, bytes |-> FoldLeftSeq([y \in 1..height |-> Row(y)] \o <<>>)]
  IN [i \in 1..3 |-> Plane(i)] \o <<>>
\* What a frame shows as [planes, space]. One without planes of Y, U and V gets the ones of BT.601, which VP8 has.
CoderPicture(frame) ==
  LET isPlain == IF frame.resource.k = "planes" THEN ~FrameIsRgb(frame.format) ELSE FALSE
      target == IF frame.space.primaries = SV("smpte432") THEN N("display-p3") ELSE N("srgb")
      octets == FramePacked(FrameColors(frame, frame.box, target), N("RGBX"))
  IN IF isPlain THEN [planes |-> CoderPlanes(frame), space |-> frame.space] ELSE [planes |-> VpShaded(octets, frame.box[3], frame.box[4]), space |-> [FrameRgbSpace(target) EXCEPT !.matrix = SV("smpte170m"), !.fullRange = False]]
\* The next quantizer, after a frame that took some octets of the ones that the bit rate gives it.
CoderNextQuantizer(config, quantizer, size) ==
  LET share == NumDiv(NumMul(NumFromInt(size), NumFromInt(8)), NumDiv(config["bitrate"].value, IF "framerate" \in DOMAIN config THEN config["framerate"].value ELSE NumFromInt(30)))
      IsOver(times) == NumLess(NumFromInt(times), share)
      next == quantizer + (IF IsOver(4) THEN 24 ELSE IF IsOver(2) THEN 12 ELSE IF IsOver(1) THEN 4 ELSE -2)
  IN IF "bitrate" \notin DOMAIN config THEN quantizer ELSE IntegerMin(120, IntegerMax(4, next))
\* Codes a frame [frame, isKey]. Frames of a higher layer build on the last frame of the lowest one, and no frame builds on them.
CoderFilmed(slots, item) ==
  LET config == slots.config
      frame == item.frame
      inner == slots.inner
      width == NumToInt(config["width"].value)
      height == NumToInt(config["height"].value)
      isKey == item.isKey \/ inner.last = Absent
      count == IF isKey THEN 0 ELSE inner.count
      layers == CoderLayers(config)
      layer == CASE layers = 2 -> count % 2 [] layers = 3 -> IF count % 2 = 1 THEN 2 ELSE (count \div 2) % 2 [] OTHER -> 0
      picture == CoderPicture(frame)
      coded == VpEncode(IF isKey THEN Absent ELSE inner.last, [width |-> width, height |-> height, quantizer |-> inner.quantizer, frame |-> VpFitted(picture.planes, width, height), isKept |-> layer = 0])
      Given(name) == (IF name = "displayAspectWidth" THEN "displayWidth" ELSE "displayHeight")
      told == [name \in {"codec", "codedWidth", "codedHeight", "colorSpace", "rotation", "flip"} \cup {side \in {"displayAspectWidth", "displayAspectHeight"} : Given(side) \in DOMAIN config} |->
                CASE name = "codec" -> config["codec"] [] name = "codedWidth" -> config["width"] [] name = "codedHeight" -> config["height"] [] name = "colorSpace" -> picture.space [] name = "rotation" -> IntV(frame.turn) [] name = "flip" -> Bool(frame.isFlipped) [] OTHER -> config[Given(name)]] @@ <<>>
      output == [bytes |-> coded.bytes, type |-> IF isKey THEN SV("key") ELSE SV("delta"), timestamp |-> frame.timestamp, duration |-> frame.duration, told |-> told, layer |-> IF layers = 1 THEN Absent ELSE layer]
  IN [inner |-> [last |-> IF layer = 0 THEN coded.frame ELSE inner.last, quantizer |-> CoderNextQuantizer(config, inner.quantizer, Len(coded.bytes)), count |-> count + 1], list |-> <<output>>]
\* The size at which a picture shows with the ratio of a configuration, which grows one side.
CoderStretched(config, width, height) ==
  LET across == config["displayAspectWidth"].value
      down == config["displayAspectHeight"].value
      wide == NumMul(height, across)
      high == NumMul(width, down)
  IN IF "displayAspectWidth" \notin DOMAIN config THEN <<width, height>> ELSE IF NumLess(high, wide) THEN <<MathRound(NumDiv(wide, down)), height>> ELSE <<width, MathRound(NumDiv(high, across))>>
\* Frames from a chunk. A stream of VP8 names no more of its colors than the matrix.
CoderSeen(slots, chunk) ==
  LET config == slots.config
      decoded == VpDecode(IF slots.inner = Empty THEN Absent ELSE slots.inner, BlockBytes(chunk.block, chunk.at, chunk.size))
      width == decoded.memory.width
      height == decoded.memory.height
      turn == FrameTurn(config["rotation"].value)
      planes == VpPlanes(FrameUp(width, 16), FrameUp(height, 16))
      frame == [resource |-> [k |-> "planes", block |-> decoded.frame, planes |-> [i \in 1..3 |-> [offset |-> planes[i][1], stride |-> planes[i][2]]] \o <<>>], format |-> N("I420"), sides |-> <<width, height>>, box |-> <<0, 0, width, height>>, turn |-> turn,
                isFlipped |-> config["flip"] = True, shown |-> FrameTurned(turn, CoderStretched(config, NumFromInt(width), NumFromInt(height))),
                space |-> IF "colorSpace" \in DOMAIN config THEN FrameSpaceOf(config["colorSpace"]) ELSE [FrameNoSpace EXCEPT !.matrix = SV("smpte170m"), !.fullRange = False],
                timestamp |-> chunk.timestamp, duration |-> chunk.duration, metadata |-> <<>>, detached |-> FALSE]
  IN IF decoded = Absent THEN Absent ELSE [inner |-> decoded.memory, list |-> IF decoded.isShown THEN <<frame>> ELSE <<>>]
\* Gives a coded frame to the callback.
CoderGiveFilm(s, this, output) ==
  LET slots == Slots(s, this)
      chunk == WebAlloc(s, "EncodedVideoChunk", [type |-> output.type, timestamp |-> output.timestamp, duration |-> output.duration, block |-> BlockStore(ZeroBlock(Len(output.bytes)), 0, output.bytes), at |-> 0, size |-> Len(output.bytes)])
      isTold == slots.told = output.told
      about == [name \in (IF isTold THEN {} ELSE {"decoderConfig"}) \cup (IF output.layer = Absent THEN {} ELSE {"svc"}) |-> IF name = "svc" THEN [field \in {"temporalLayerId"} |-> IntV(output.layer)] ELSE output.told]
      shown == WebOfDictionary(chunk.s, "EncodedVideoChunkMetadata", about)
  IN CoderCall(SetSlots(shown.s, this, [told |-> output.told]), this, slots.onOutput, N("EncodedVideoChunkOutputCallback"), <<chunk.v, shown.v>>)
