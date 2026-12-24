\* The compression streams of the binding (node_zlib.cc). Slot zlib has what the library asked for, stream zlib's own state (Absent before the
\* first use), error zlib's last code, and pending is set while a write is under way.
ZlibModes == <<"deflate", "inflate", "gzip", "gunzip", "deflate raw", "inflate raw", "unzip", "brotli decode", "brotli encode", "zstd compress", "zstd decompress">>
ZlibErrors == [code \in {0 - 6, 0 - 5, 0 - 4, 0 - 3, 0 - 2, 0 - 1, 0, 1, 2} |->
  CASE code = 0 - 6 -> N("Z_VERSION_ERROR") [] code = 0 - 5 -> N("Z_BUF_ERROR") [] code = 0 - 4 -> N("Z_MEM_ERROR") [] code = 0 - 3 -> N("Z_DATA_ERROR") [] code = 0 - 2 -> N("Z_STREAM_ERROR")
    [] code = 0 - 1 -> N("Z_ERRNO") [] code = 0 -> N("Z_OK") [] code = 1 -> N("Z_STREAM_END") [] code = 2 -> N("Z_NEED_DICT")]
ZlibIsDeflate(zlib) == zlib.mode \in {"deflate", "gzip", "deflate raw"}
\* An error as [text, code, number], or Absent.
ZlibError(zlib, text) == [text |-> IF zlib.stream = Absent THEN text ELSE IF zlib.stream.message = <<>> THEN text ELSE zlib.stream.message, code |-> ZlibErrors[zlib.error], number |-> zlib.error]

ZlibSetDictionary(zlib) ==
  LET did == IF ZlibIsDeflate(zlib) THEN FlateDictionary(zlib.stream, zlib.dictionary) ELSE InflateLearn(zlib.stream, zlib.dictionary)
  IN IF zlib.dictionary = <<>> \/ zlib.mode \notin {"deflate", "deflate raw", "inflate raw"} THEN zlib ELSE [zlib EXCEPT !.stream = did.z, !.error = did.code]
ZlibStart(zlib) ==
  LET stream == IF ZlibIsDeflate(zlib) THEN FlateNew(zlib.level, zlib.bits, zlib.memory, zlib.strategy, CASE zlib.mode = "gzip" -> 2 [] zlib.mode = "deflate" -> 1 [] OTHER -> 0)
                ELSE InflateNew(zlib.bits, CASE zlib.mode = "gunzip" -> 2 [] zlib.mode = "unzip" -> 3 [] zlib.mode = "inflate" -> 1 [] OTHER -> 0)
  IN IF zlib.stream # Absent THEN zlib ELSE IF stream = Empty THEN [zlib EXCEPT !.error = 0 - 2, !.dictionary = <<>>, !.mode = "none"] ELSE ZlibSetDictionary([zlib EXCEPT !.stream = stream, !.error = 0])
ZlibFreshStream(zlib) ==
  LET stream == IF ZlibIsDeflate(zlib) THEN FlateReset(zlib.stream) ELSE InflateReset(zlib.stream)
  IN ZlibSetDictionary([zlib EXCEPT !.stream = [stream EXCEPT !.input = zlib.stream.input, !.at = zlib.stream.at, !.room = zlib.stream.room, !.out = zlib.stream.out], !.error = 0, !.isComplete = TRUE, !.hasOutput = FALSE])
\* A file that starts as gzip's do is one, and anything else is zlib's.
ZlibSniffed(zlib, input) ==
  LET one == IF zlib.sniffed = 1 THEN 1 ELSE 2
  IN IF zlib.mode # "unzip" \/ input = <<>> THEN zlib ELSE IF zlib.sniffed = 0 /\ input[1] # 31 THEN [zlib EXCEPT !.mode = "inflate"] ELSE IF Len(input) < one THEN [zlib EXCEPT !.sniffed = 1]
     ELSE IF input[one] = 139 THEN [zlib EXCEPT !.mode = "gunzip", !.sniffed = 2] ELSE [zlib EXCEPT !.mode = "inflate", !.sniffed = 1]
\* What a write does, as zlib with its stream's output and input left: out, left and room.
ZlibDeflated(zlib, input, room, flush) ==
  LET did == FlateRun(zlib.stream, input, room, flush)
  IN [zlib EXCEPT !.stream = did.z, !.error = did.code, !.hasOutput = IF did.code = 1 THEN FALSE ELSE @ \/ did.z.out # <<>>, !.isComplete = IF did.code = 1 THEN TRUE ELSE IF did.code \in {0, 0 - 5} THEN FALSE ELSE @,
       !.out = did.z.out, !.left = Len(input) - did.z.at, !.room = room - Len(did.z.out)]
ZlibInflated(zlib, input, room, flush) ==
  LET did == InflateRun(zlib.stream, input, room, flush)
      rest == SubSeq(input, did.z.at + 1, Len(input))
      now == [zlib EXCEPT !.stream = did.z, !.error = did.code, !.out = zlib.out \o did.z.out, !.left = Len(rest), !.room = room - Len(did.z.out)]
      learned == InflateLearn(did.z, zlib.dictionary)
      isNext == rest # <<>> /\ zlib.mode = "gunzip" /\ did.code = 1 /\ ~zlib.rejects
  IN IF did.code = 2 /\ zlib.mode # "inflate raw" /\ zlib.dictionary # <<>> THEN
       (IF learned.code = 0 THEN ZlibInflated([now EXCEPT !.stream = learned.z], rest, now.room, flush) ELSE [now EXCEPT !.error = IF learned.code = 0 - 3 THEN 2 ELSE learned.code])
     ELSE IF isNext /\ rest[1] # 0 THEN ZlibInflated([now EXCEPT !.stream = InflateReset(did.z)], rest, now.room, flush) ELSE now
ZlibWork(zlib, input, room, flush) ==
  CASE zlib.mode = "brotli encode" -> BrotliCompressed(zlib, input, room, flush) [] zlib.mode = "brotli decode" -> BrotliUnpacked(zlib, input, room, flush)
    [] zlib.mode = "zstd compress" -> ZstdCompressed(zlib, input, room, flush) [] zlib.mode = "zstd decompress" -> ZstdUnpacked(zlib, input, room, flush) [] OTHER -> ZlibDone(zlib, input, room, flush)
ZlibDone(zlib, input, room, flush) ==
  LET started == ZlibStart([zlib EXCEPT !.flush = flush, !.out = <<>>, !.left = Len(input), !.room = room])
      sniffed == ZlibSniffed(started, input)
  IN IF zlib.stream = Absent /\ started.error # 0 THEN started ELSE IF ZlibIsDeflate(started) THEN ZlibDeflated(started, input, room, flush) ELSE ZlibInflated(sniffed, input, room, flush)
ZlibFault(zlib) == IF zlib.mode \in {"brotli encode", "brotli decode"} THEN BrotliFault(zlib) ELSE IF zlib.mode \in {"zstd compress", "zstd decompress"} THEN ZstdFault(zlib) ELSE ZlibDoneFault(zlib)
ZlibDoneFault(zlib) ==
  CASE zlib.error \in {0, 0 - 5} -> IF zlib.room # 0 /\ zlib.flush = 4 THEN ZlibError(zlib, N("unexpected end of file")) ELSE Absent
    [] zlib.error = 1 -> Absent
    [] zlib.error = 2 -> ZlibError(zlib, IF zlib.dictionary = <<>> THEN N("Missing dictionary") ELSE N("Bad dictionary"))
    [] OTHER -> ZlibError(zlib, N("Zlib error"))

NodeBases_zlib_Zlib == <<"Compression", "Async">>
NodeZlibWrap(s, nt, zlib) == NodeWrap(s, nt, N("ZLIB"), [zlib |-> zlib, result |-> Absent, told |-> Absent, isWriting |-> FALSE, closesLater |-> FALSE, isClosed |-> FALSE])
Node_zlib_Zlib_new(s, nt, a) ==
  NodeZlibWrap(s, nt, [mode |-> ZlibModes[NodeInt(a[1])], isUnzip |-> NodeInt(a[1]) = 7, level |-> 0, bits |-> 0, memory |-> 0, strategy |-> 0, rejects |-> FALSE, dictionary |-> <<>>, stream |-> Absent, error |-> 0, flush |-> 0,
    isComplete |-> TRUE, hasOutput |-> FALSE, sniffed |-> 0, out |-> <<>>, left |-> 0, room |-> 0])
Node_zlib_Zlib_init(s, this, a) ==
  LET zlib == Slots(s, this).zlib
      given == [zlib EXCEPT !.bits = NodeInt(a[1]), !.level = NodeInt(a[2]), !.memory = NodeInt(a[3]), !.strategy = NodeInt(a[4]), !.rejects = Arg(a, 8) = True,
                 !.dictionary = IF ~IsObject(Arg(a, 7)) THEN <<>> ELSE IF SerIsView(s, a[7]) THEN NodeOctets(s, a[7], NodeRaw) ELSE <<>>]
  IN Ok(SetSlots(s, this, [zlib |-> given, result |-> a[5], told |-> a[6]]), Undefined)
\* Tells the library of an error. The stream closes if it was asked to meanwhile.
NodeZlibFail(s, this, error) ==
  LET told == NodeCall(s, this, SV("onerror"), <<Str(error.text), IntV(error.number), Str(error.code)>>).s
      now == SetSlots(told, this, [isWriting |-> FALSE])
  IN IF Slots(told, this).closesLater THEN NodeZlibClose(now, this) ELSE now
NodeZlibClose(s, this) == IF Slots(s, this).isWriting THEN SetSlots(s, this, [closesLater |-> TRUE]) ELSE SetSlots(s, this, [closesLater |-> FALSE, isClosed |-> TRUE, zlib |-> [Slots(s, this).zlib EXCEPT !.stream = Absent, !.out = <<>>, !.dictionary = <<>>]])
NodeCompression_close(s, this, a) == Ok(NodeZlibClose(s, this), Undefined)
NodeCompression_reset(s, this, a) ==
  LET slots == Slots(s, this)
      zlib == slots.zlib
      now == ZlibStart(IF zlib.isUnzip THEN [zlib EXCEPT !.mode = "unzip", !.sniffed = 0] ELSE zlib)
      fresh == ZlibFreshStream(now)
      s1 == SetSlots(s, this, [zlib |-> IF now.error # 0 /\ zlib.stream = Absent THEN now ELSE fresh])
      error == NodePlainError(s, "Error", N("Cannot reset zlib stream while a write is in progress"))
  IN IF slots.isWriting THEN ThrowValue(error.s, error.v)
     ELSE IF zlib.mode = "zstd compress" /\ ~zlib.isComplete /\ zlib.hasOutput THEN Ok(NodeZlibFail(s, this, ZstdHalfFrame), Undefined)
     ELSE IF zlib.mode \in {"brotli encode", "brotli decode", "zstd compress", "zstd decompress"} THEN Ok(SetSlots(s, this, [zlib |-> [zlib EXCEPT !.stream = Absent]]), Undefined)
     ELSE IF zlib.mode = "gzip" /\ ~zlib.isComplete /\ zlib.hasOutput THEN Ok(NodeZlibFail(s, this, [text |-> N("Cannot reset a gzip stream with an incomplete member; end the stream or start a new gzip compressor"), code |-> N("ERR_ZLIB_INCOMPLETE_FRAME"), number |-> 0 - 2]), Undefined)
     ELSE IF zlib.stream = Absent /\ now.error # 0 THEN Ok(NodeZlibFail(s1, this, ZlibError(now, N("Failed to init stream before reset"))), Undefined)
     ELSE IF fresh.error # 0 THEN Ok(NodeZlibFail(s1, this, ZlibError(fresh, N("Failed to set dictionary"))), Undefined) ELSE Ok(s1, Undefined)
Node_zlib_Zlib_params(s, this, a) ==
  LET zlib == Slots(s, this).zlib
      now == ZlibStart(zlib)
      rest == SubSeq(now.stream.input, now.stream.at + 1, Len(now.stream.input))
      did == FlateParams(now.stream, NodeInt(a[1]), NodeInt(a[2]), rest, now.stream.room)
      set == IF now.mode \in {"deflate", "deflate raw"} THEN [now EXCEPT !.stream = did.z, !.error = did.code] ELSE [now EXCEPT !.error = 0]
  IN IF zlib.stream = Absent /\ now.error # 0 THEN Ok(NodeZlibFail(SetSlots(s, this, [zlib |-> now]), this, ZlibError(now, N("Failed to init stream before set parameters"))), Undefined)
     ELSE IF set.error \notin {0, 0 - 5} THEN Ok(NodeZlibFail(SetSlots(s, this, [zlib |-> set]), this, ZlibError(set, N("Failed to set parameters"))), Undefined) ELSE Ok(SetSlots(s, this, [zlib |-> set]), Undefined)
\* Does a write that the library asked for: the output goes to its buffer, and what is left of the input and the room to the result.
NodeZlibWork(s, this, a) ==
  LET zlib == Slots(s, this).zlib
      input == IF a[2] = Null THEN <<>> ELSE NodeBytesIn(s, a[2], NodeInt(a[3]), NodeInt(a[4]))
      did == ZlibWork(zlib, input, NodeInt(a[7]), NodeInt(a[1]))
  IN SetSlots(NodePutBytes(s, a[5], NodeInt(a[6]), did.out), this, [zlib |-> did])
NodeZlibTell(s, this) == LET slots == Slots(s, this) IN NodeWriteInt(NodeWriteInt(s, slots.result, 0, slots.zlib.room), slots.result, 1, slots.zlib.left)
\* Offsets and sizes are unsigned, so one below zero is far past the end.
NodeZlibFits(all, from, count) == NodeInt(from) >= 0 /\ NodeInt(count) >= 0 /\ NodeInt(from) + NodeInt(count) <= all
NodeZlibBounds(s, a) ==
  IF a[2] # Null /\ ~NodeZlibFits(NodeLengthOf(s, a[2]), a[3], a[4]) THEN N("input buffer is out of bounds") ELSE IF ~NodeZlibFits(NodeLengthOf(s, a[5]), a[6], a[7]) THEN N("output buffer is out of bounds") ELSE <<>>
NodeCompression_writeSync(s, this, a) ==
  LET s1 == NodeZlibWork(SetSlots(s, this, [isWriting |-> TRUE]), this, a)
      fault == ZlibFault(Slots(s1, this).zlib)
  IN IF NodeZlibBounds(s, a) # <<>> THEN NodeThrow(s, "RangeError", N("ERR_OUT_OF_RANGE"), NodeZlibBounds(s, a)) ELSE IF fault # Absent THEN Ok(NodeZlibFail(s1, this, fault), Undefined) ELSE Ok(SetSlots(NodeZlibTell(s1, this), this, [isWriting |-> FALSE]), Undefined)
NodeCompression_write(s, this, a) ==
  IF NodeZlibBounds(s, a) # <<>> THEN NodeThrow(s, "RangeError", N("ERR_OUT_OF_RANGE"), NodeZlibBounds(s, a)) ELSE Ok(NodeRequest(SetSlots(s, this, [isWriting |-> TRUE]), [kind |-> "zlib", stream |-> this, a |-> a]), Undefined)
NodeRunZlib(s, task) ==
  LET this == task.stream
      did == SetSlots(NodeZlibWork(NodeRequestCount(s, 0 - 1), this, task.a), this, [isWriting |-> FALSE])
      fault == ZlibFault(Slots(did, this).zlib)
      told == NodeCallWith(NodeZlibTell(did, this), this, Slots(did, this).told, <<>>).s
  IN IF fault # Absent THEN NodeZlibFail(did, this, fault) ELSE IF Slots(told, this).closesLater THEN NodeZlibClose(told, this) ELSE told

\* The checksums go on from the value of an earlier one, which is as it was after its last inversion.
ZlibHalves(v) == LET high == NumToInt(MathFloor(NumDivide(v.value, NumFromInt(65536)))) IN <<high, NumToInt(NumSub(v.value, NumMul(NumFromInt(high), NumFromInt(65536))))>>
ZlibInverted(sum) == <<65535 - sum[1], 65535 - sum[2]>>
ZlibSum(sum) == Num(NumAdd(NumMul(NumFromInt(sum[1]), NumFromInt(65536)), NumFromInt(sum[2])))
ZlibCastagnoliRow(high, low, bit) ==
  LET one == high \div 2
      two == low \div 2 + 32768 * (high % 2)
  IN IF bit = 8 THEN <<high, low>> ELSE IF low % 2 = 1 THEN ZlibCastagnoliRow(BitwiseInt("xor", one, 33526), BitwiseInt("xor", two, 15224), bit + 1) ELSE ZlibCastagnoliRow(one, two, bit + 1)
ZlibCastagnoliRows == [i \in 1..256 |-> ZlibCastagnoliRow(0, i - 1, 0)]
ZlibCastagnoli(octets, i, high, low) ==
  IF high + low >= 0 /\ i > Len(octets) THEN <<high, low>>
  ELSE LET row == ZlibCastagnoliRows[BitwiseInt("xor", low % 256, octets[i]) + 1]
       IN ZlibCastagnoli(octets, i + 1, BitwiseInt("xor", high \div 256, row[1]), BitwiseInt("xor", low \div 256 + 256 * (high % 256), row[2]))
Node_zlib_crc32(s, this, a) == Ok(s, ZlibSum(ZlibInverted(FlateCrc(ZlibInverted(ZlibHalves(a[2])), NodeOctets(s, a[1], NodeUtf8)))))
Node_zlib_crc32c(s, this, a) == LET start == ZlibInverted(ZlibHalves(a[2])) IN Ok(s, ZlibSum(ZlibInverted(ZlibCastagnoli(NodeOctets(s, a[1], NodeUtf8), 1, start[1], start[2]))))
