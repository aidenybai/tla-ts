\* The buffer and string_decoder bindings (node_buffer.cc, string_bytes.cc). An encoding is its number in enum encoding.
NodeAscii == 0
NodeUtf8 == 1
NodeBase64 == 2
NodeUcs2 == 3
NodeLatin1 == 4
NodeHex == 5
NodeRaw == 6
NodeBase64Url == 7
NodeEncodingNames ==
  <<<<N("utf8"), 1>>, <<N("utf-8"), 1>>, <<N("latin1"), 4>>, <<N("binary"), 4>>, <<N("ucs2"), 3>>, <<N("ucs-2"), 3>>, <<N("utf16le"), 3>>, <<N("utf-16le"), 3>>, <<N("base64"), 2>>, <<N("base64url"), 7>>, <<N("hex"), 5>>,
    <<N("ascii"), 0>>, <<N("buffer"), 6>>>>
NodeEncodingOf(v, default) ==
  LET found == SelectSeq(NodeEncodingNames, LAMBDA pair : pair[1] = WebLower(v.value)) IN
  IF IsNumber(v) THEN NodeInt(v) ELSE IF ~IsString(v) THEN default ELSE IF found = <<>> THEN default ELSE found[1][2]
\* The octets of a string, and how many of them fit in a space without parting a character.
NodeBytesOf(units, encoding) ==
  CASE encoding \in {NodeUtf8, NodeRaw} -> WebUtf8Encode(WebScalars(units))
    [] encoding \in {NodeAscii, NodeLatin1} -> [i \in DOMAIN units |-> units[i] % 256]
    [] encoding = NodeUcs2 -> [i \in 1 .. 2 * Len(units) |-> IF i % 2 = 1 THEN units[(i + 1) \div 2] % 256 ELSE units[i \div 2] \div 256]
    [] encoding = NodeHex -> NodeHexBytes(units, NodeHexCount(units, 1))
    [] OTHER -> NodeBase64Bytes(units)
NodeHexDigit(c) == CASE c \in 48 .. 57 -> c - 48 [] c \in 65 .. 70 -> c - 55 [] c \in 97 .. 102 -> c - 87 [] OTHER -> 16
NodeHexCount(units, i) == IF 2 * i > Len(units) THEN i - 1 ELSE IF NodeHexDigit(units[2 * i - 1]) = 16 \/ NodeHexDigit(units[2 * i]) = 16 THEN i - 1 ELSE NodeHexCount(units, i + 1)
NodeHexBytes(units, count) == [i \in 1 .. count |-> 16 * NodeHexDigit(units[2 * i - 1]) + NodeHexDigit(units[2 * i])]
\* A lenient decoding (nbytes::Base64Decode), which takes both alphabets, leaves out what is in neither and ends at the first "=".
NodeBase64Digit(c) ==
  CASE c \in 65 .. 90 -> c - 65 [] c \in 97 .. 122 -> c - 71 [] c \in 48 .. 57 -> c + 4 [] c \in {43, 45} -> 62 [] c \in {47, 95} -> 63 [] OTHER -> 64
NodeBase64Bytes(units) ==
  LET end == WebFirstOf(units, {61}, 1)
      kept == SelectSeq(SubSeq(units, 1, end - 1), LAMBDA c : NodeBase64Digit(c) < 64)
      Digit(i) == IF i > Len(kept) THEN 0 ELSE NodeBase64Digit(kept[i])
      count == (Len(kept) * 3) \div 4
  IN [i \in 1 .. count |-> LET first == 4 * ((i - 1) \div 3) + ((i - 1) % 3) + 1 IN
        CASE i % 3 = 1 -> Digit(first) * 4 + Digit(first + 1) \div 16
          [] i % 3 = 2 -> (Digit(first) % 16) * 16 + Digit(first + 1) \div 4
          [] OTHER -> (Digit(first) % 4) * 64 + Digit(first + 1)]
NodeFit(bytes, encoding, space) ==
  IF Len(bytes) <= space THEN bytes
  ELSE IF encoding = NodeUcs2 THEN SubSeq(bytes, 1, space - (space % 2))
  ELSE IF encoding \in {NodeUtf8, NodeRaw} THEN SubSeq(bytes, 1, NodeWholeEnd(bytes, space))
  ELSE SubSeq(bytes, 1, space)
NodeWholeEnd(bytes, end) == IF bytes[end + 1] \in 128 .. 191 THEN NodeWholeEnd(bytes, end - 1) ELSE end
NodeTextOf(bytes, encoding) ==
  CASE encoding \in {NodeUtf8, NodeRaw} -> WebUtf8Decode(bytes)
    [] encoding = NodeAscii -> [i \in DOMAIN bytes |-> bytes[i] % 128]
    [] encoding = NodeLatin1 -> bytes
    [] encoding = NodeUcs2 -> [i \in 1 .. Len(bytes) \div 2 |-> bytes[2 * i - 1] + 256 * bytes[2 * i]]
    [] encoding = NodeHex -> [i \in 1 .. 2 * Len(bytes) |-> LET byte == bytes[(i + 1) \div 2] IN NodeHexText(IF i % 2 = 1 THEN byte \div 16 ELSE byte % 16)]
    [] encoding = NodeBase64 -> EncodeBase64(bytes, 1, Base64Digits, FALSE)
    [] OTHER -> EncodeBase64(bytes, 1, Base64UrlDigits, TRUE)
NodeHexText(digit) == IF digit < 10 THEN 48 + digit ELSE 87 + digit

NodeLengthOf(s, v) == StreamViewOf(s, v).length
NodeBytesIn(s, v, from, count) == LET view == StreamViewOf(s, v) IN IF count <= 0 THEN <<>> ELSE BufferBytes(s, view.buffer, view.offset + from, count)
NodePutBytes(s, v, from, bytes) == LET view == StreamViewOf(s, v) IN IF bytes = <<>> THEN s ELSE SetBufferBytes(s, view.buffer, view.offset + from, bytes)
\* A Buffer of some octets.
NodeBuffer(s, bytes) == LET made == StreamBytes(s, bytes) IN [s |-> SetO(made.s, made.v, [O(made.s, made.v) EXCEPT !.proto = NodeState(s).bufferPrototype]), v |-> made.v]
Node_buffer_setBufferPrototype(s, this, a) == Ok(SetNode(s, [bufferPrototype |-> a[1]]), Undefined)
Node_buffer_setDetachKey(s, this, a) == Ok(s, Undefined)
Node_buffer_createUnsafeArrayBuffer(s, this, a) == Construct(s, Intrinsic(s, "ArrayBuffer"), <<a[1]>>, Intrinsic(s, "ArrayBuffer"))
Node_buffer_arrayBufferAlignedOffset(s, this, a) == Ok(s, IntV(0))
Node_buffer_byteLengthUtf8(s, this, a) == Ok(s, IntV(Len(WebUtf8Encode(WebScalars(a[1].value)))))
Node_buffer_byteLengthUtf8Fast(s, this, a) == Node_buffer_byteLengthUtf8(s, this, a)
Node_buffer_stringLengthUtf8(s, this, a) == Ok(s, IntV(Len(WebUtf8Decode(WebSourceBytes(s, a[1])))))
Node_buffer_copy(s, this, a) ==
  LET count == NodeInt(a[5]) IN Ok(NodePutBytes(s, a[2], NodeInt(a[3]), NodeBytesIn(s, a[1], NodeInt(a[4]), count)), IntV(count))
Node_buffer_copyArrayBuffer(s, this, a) ==
  Ok(IF NodeInt(a[5]) = 0 THEN s ELSE SetBufferBytes(s, a[1], NodeInt(a[2]), BufferBytes(s, a[3], NodeInt(a[4]), NodeInt(a[5]))), Undefined)
NodeOrder(left, right) == IF left = right THEN 0 ELSE IF LexLess(left, right) THEN 0 - 1 ELSE 1
Node_buffer_compare(s, this, a) == Ok(s, IntV(NodeOrder(WebSourceBytes(s, a[1]), WebSourceBytes(s, a[2]))))
Node_buffer_compareOffset(s, this, a) ==
  LET target == NodeInt(a[3])
      source == NodeInt(a[4])
      Part(v, from, length) == LET left == NodeLengthOf(s, v) - from IN NodeBytesIn(s, v, from, IF length < left THEN length ELSE left)
  IN IF source > NodeLengthOf(s, a[1]) THEN NodeThrow(s, "RangeError", N("ERR_OUT_OF_RANGE"), N("The value of \"sourceStart\" is out of range."))
     ELSE IF target > NodeLengthOf(s, a[2]) THEN NodeThrow(s, "RangeError", N("ERR_OUT_OF_RANGE"), N("The value of \"targetStart\" is out of range."))
     ELSE Ok(s, IntV(NodeOrder(Part(a[1], source, NodeInt(a[6])), Part(a[2], target, NodeInt(a[5])))))
Node_buffer_fill(s, this, a) ==
  LET from == NodeIndex(a, 3, 0)
      end == NodeIndex(a, 4, 0)
      encoding == NodeEncodingOf(Arg(a, 5), NodeUtf8)
      number == ToUint32(s, a[2])
      isGiven == WebIsSource(s, a[2])
      given == IF isGiven THEN WebSourceBytes(s, a[2]) ELSE NodeBytesOf(a[2].value, encoding)
      count == end - from
      bytes == IF isGiven \/ IsString(a[2]) THEN given ELSE <<NumToInt(NumRem(Val(number).value, NumFromInt(256)))>>
  IN IF from = Absent \/ end = Absent THEN NodeOutOfRange(s) ELSE IF from > end \/ end > NodeLengthOf(s, a[1]) THEN Ok(s, IntV(0 - 2))
     ELSE IF ~isGiven /\ ~IsString(a[2]) /\ IsAbrupt(number) THEN number
     ELSE IF count = 0 THEN Ok(s, Undefined) ELSE IF bytes = <<>> THEN Ok(s, IntV(0 - 1))
     ELSE Ok(NodePutBytes(s, a[1], from, [i \in 1 .. count |-> bytes[((i - 1) % Len(bytes)) + 1]]), Undefined)
\* An index argument, or Absent where it is out of range.
NodeIndex(a, i, default) == LET v == Arg(a, i) IN IF v = Undefined THEN default ELSE IF NumLess(v.value, PosZero) THEN Absent ELSE NodeInt(v)
NodeOutOfRange(s) == NodeThrow(s, "RangeError", N("ERR_OUT_OF_RANGE"), N("Index out of range"))
NodeSlice(s, a, encoding) ==
  LET length == NodeLengthOf(s, a[1])
      from == NodeIndex(a, 2, 0)
      end == NodeIndex(a, 3, length)
      units == NodeTextOf(NodeBytesIn(s, a[1], from, end - from), encoding)
  IN IF ~WebIsSource(s, Arg(a, 1)) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("argument must be a buffer"))
     ELSE IF length = 0 THEN Ok(s, EmptyStr) ELSE IF from = Absent \/ end = Absent THEN NodeOutOfRange(s) ELSE IF end <= from THEN Ok(s, EmptyStr)
     ELSE IF end > length THEN NodeOutOfRange(s) ELSE Ok(s, Str(units))
Node_buffer_asciiSlice(s, this, a) == NodeSlice(s, a, NodeAscii)
Node_buffer_base64Slice(s, this, a) == NodeSlice(s, a, NodeBase64)
Node_buffer_base64urlSlice(s, this, a) == NodeSlice(s, a, NodeBase64Url)
Node_buffer_latin1Slice(s, this, a) == NodeSlice(s, a, NodeLatin1)
Node_buffer_hexSlice(s, this, a) == NodeSlice(s, a, NodeHex)
Node_buffer_ucs2Slice(s, this, a) == NodeSlice(s, a, NodeUcs2)
Node_buffer_utf8Slice(s, this, a) == NodeSlice(s, a, NodeUtf8)
NodeStringWrite(s, a, encoding) ==
  LET length == NodeLengthOf(s, a[1])
      from == NodeIndex(a, 3, 0)
      most == NodeIndex(a, 4, length - from)
      space == IF most < length - from THEN most ELSE length - from
      bytes == NodeFit(NodeBytesOf(a[2].value, encoding), encoding, space)
  IN IF ~WebIsSource(s, Arg(a, 1)) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("argument must be a buffer"))
     ELSE IF ~IsString(Arg(a, 2)) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("argument must be a string"))
     ELSE IF from = Absent THEN NodeOutOfRange(s)
     ELSE IF from > length THEN NodeThrow(s, "RangeError", N("ERR_BUFFER_OUT_OF_BOUNDS"), N("\"offset\" is outside of buffer bounds"))
     ELSE IF most = Absent THEN NodeOutOfRange(s) ELSE IF space <= 0 THEN Ok(s, IntV(0)) ELSE Ok(NodePutBytes(s, a[1], from, bytes), IntV(Len(bytes)))
Node_buffer_base64Write(s, this, a) == NodeStringWrite(s, a, NodeBase64)
Node_buffer_base64urlWrite(s, this, a) == NodeStringWrite(s, a, NodeBase64Url)
Node_buffer_hexWrite(s, this, a) == NodeStringWrite(s, a, NodeHex)
Node_buffer_ucs2Write(s, this, a) == NodeStringWrite(s, a, NodeUcs2)
Node_buffer_asciiWriteStatic(s, this, a) == NodeStringWrite(s, a, NodeLatin1)
Node_buffer_latin1WriteStatic(s, this, a) == NodeStringWrite(s, a, NodeLatin1)
Node_buffer_utf8WriteStatic(s, this, a) == NodeStringWrite(s, a, NodeUtf8)

\* A search from an offset, by steps of a unit of one or two octets, as an offset or -1.
NodeSearch(s, a, needle, offset, encoding, isForward, end, isAligned) ==
  LET whole == NodeLengthOf(s, a[1])
      isWide == encoding = NodeUcs2
      length == IF isWide /\ isAligned THEN whole - (whole % 2) ELSE whole
      bounded == IF NumLess(end, PosZero) THEN 0 ELSE IF NumLess(NumFromInt(length), end) THEN length ELSE NumToInt(end)
      stop == IF isWide THEN bounded - (bounded % 2) ELSE bounded
      at == NodeSearchStart(length, offset, Len(needle), isForward)
      clamped == IF ~isForward /\ at >= stop THEN stop - 1 ELSE at
      from == IF isAligned /\ isWide /\ isForward THEN clamped + (clamped % 2) ELSE clamped
      bytes == NodeBytesIn(s, a[1], 0, stop)
      step == IF isWide THEN 2 ELSE 1
      sought == IF isWide THEN SubSeq(needle, 1, Len(needle) - (Len(needle) % 2)) ELSE needle
      start == from \div step
      last == stop \div step - Len(sought) \div step
      Matches(i) == bytes[i * step + 1] = sought[1] /\ SubSeq(bytes, i * step + 1, i * step + Len(sought)) = sought
      found == IF isForward THEN NodeFirst(Matches, start, last) ELSE NodeLast(Matches, IF start < last THEN start ELSE last)
  IN CASE needle = <<>> -> IF at < stop THEN at ELSE stop
       [] length = 0 \/ at < 0 \/ stop = 0 \/ (isForward /\ from >= stop) \/ (isForward /\ Len(needle) + from > stop) \/ Len(needle) > stop \/ sought = <<>> -> 0 - 1
       [] OTHER -> IF found < 0 THEN 0 - 1 ELSE found * step
NodeFirst(Matches(_), i, last) == LET hits == SelectSeq([k \in 1 .. last - i + 1 |-> i + k - 1], Matches) IN IF hits = <<>> THEN 0 - 1 ELSE hits[1]
NodeLast(Matches(_), i) == LET hits == SelectSeq([k \in 1 .. i + 1 |-> i - k + 1], Matches) IN IF hits = <<>> THEN 0 - 1 ELSE hits[1]
NodeSearchStart(length, given, count, isForward) ==
  LET offset == CASE NumLess(given, NumFromInt(0 - length)) -> 0 - length - 1 [] NumLess(NumFromInt(length), given) -> length + 1 [] OTHER -> NumToInt(given) IN
  IF offset < 0 THEN (IF offset + length >= 0 THEN length + offset ELSE IF isForward \/ count = 0 THEN 0 ELSE 0 - 1)
  ELSE IF offset + count <= length THEN offset ELSE IF count = 0 THEN length ELSE IF isForward THEN 0 - 1 ELSE length - 1
Node_buffer_indexOfString(s, this, a) ==
  LET encoding == NodeInt(a[4]) IN Ok(s, IntV(NodeSearch(s, a, NodeBytesOf(a[2].value, encoding), a[3].value, encoding, a[5] = True, a[6].value, TRUE)))
Node_buffer_indexOfBuffer(s, this, a) == Ok(s, IntV(NodeSearch(s, a, WebSourceBytes(s, a[2]), a[3].value, NodeInt(a[4]), a[5] = True, a[6].value, FALSE)))
Node_buffer_indexOfNumber(s, this, a) == Ok(s, IntV(NodeSearch(s, a, <<NumToInt(NumRem(a[2].value, NumFromInt(256)))>>, a[3].value, NodeLatin1, a[4] = True, a[5].value, FALSE)))
NodeSwap(s, a, size) ==
  LET bytes == WebSourceBytes(s, a[1]) IN
  Ok(NodePutBytes(s, a[1], 0, [i \in DOMAIN bytes |-> LET at == (i - 1) % size IN bytes[i - at + size - 1 - at]]), a[1])
Node_buffer_swap16(s, this, a) == NodeSwap(s, a, 2)
Node_buffer_swap32(s, this, a) == NodeSwap(s, a, 4)
Node_buffer_swap64(s, this, a) == NodeSwap(s, a, 8)
Node_buffer_isAscii(s, this, a) == LET bytes == WebSourceBytes(s, a[1]) IN Ok(s, Bool(\A i \in DOMAIN bytes : bytes[i] < 128))
Node_buffer_isUtf8(s, this, a) == LET bytes == WebSourceBytes(s, a[1]) IN Ok(s, Bool(WebUtf8Encode(WebUtf8Decode(bytes)) = bytes))
Node_buffer_isLatin1(s, this, a) == Ok(s, True)
Node_buffer_mask(s, this, a) ==
  LET source == WebSourceBytes(s, a[1])
      mask == WebSourceBytes(s, a[2])
  IN Ok(NodePutBytes(s, a[3], NodeInt(a[4]), [i \in 1 .. NodeInt(a[5]) |-> BitwiseInt("xor", source[i], mask[((i - 1) % 4) + 1])]), Undefined)
Node_buffer_btoa(s, this, a) == Ok(s, IF \E i \in DOMAIN a[1].value : a[1].value[i] > 255 THEN IntV(0 - 1) ELSE Str(EncodeBase64(a[1].value, 1, Base64Digits, FALSE)))
Node_buffer_atob(s, this, a) ==
  LET units == SelectSeq(a[1].value, LAMBDA c : c \notin {9, 10, 12, 13, 32})
      padding == IF Len(units) % 4 # 0 THEN 0 ELSE IF FetchStarts(Reverse(units), N("==")) THEN 2 ELSE IF FetchStarts(Reverse(units), N("=")) THEN 1 ELSE 0
      body == SubSeq(units, 1, Len(units) - padding)
  IN CASE \E i \in DOMAIN body : NodeBase64Digit(body[i]) = 64 \/ body[i] \in {45, 95} -> Ok(s, IntV(0 - 2))
       [] Len(body) % 4 = 1 -> Ok(s, IntV(0 - 1))
       [] OTHER -> Ok(s, Str(NodeBase64Bytes(body)))

\* A string decoder's state (string_decoder.cc): the octets of a character that isn't whole [0..3], how many are missing [4] and kept [5],
\* and the encoding [6].
Node_string_decoder_decode(s, this, a) ==
  LET kept == WebSourceBytes(s, a[1])
      encoding == kept[7]
      given == SubSeq(kept, 1, kept[6]) \o WebSourceBytes(s, a[2])
      left == NodeUnfinished(given, encoding)
      whole == SubSeq(given, 1, Len(given) - left[1])
      rest == SubSeq(given, Len(given) - left[1] + 1, Len(given))
      s1 == NodePutBytes(s, a[1], 0, SubSeq(rest \o <<0, 0, 0, 0>>, 1, 4) \o <<left[2], left[1]>>)
  IN IF ~WebIsSource(s, Arg(a, 2)) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("The \"buf\" argument must be an instance of Buffer, TypedArray, or DataView."))
     ELSE Ok(s1, Str(NodeTextOf(whole, encoding)))
Node_string_decoder_flush(s, this, a) ==
  LET kept == WebSourceBytes(s, a[1])
      rest == SubSeq(kept, 1, kept[6])
      count == IF kept[7] = NodeUcs2 THEN Len(rest) - (Len(rest) % 2) ELSE Len(rest)
  IN Ok(NodePutBytes(s, a[1], 4, <<0, 0>>), Str(NodeTextOf(SubSeq(rest, 1, count), kept[7])))
\* How many octets at the end belong to a character that isn't whole, and how many it misses.
NodeUnfinished(bytes, encoding) ==
  LET size == Len(bytes) IN
  CASE encoding = NodeUtf8 -> NodeUnfinishedUtf8(bytes, size, 1)
    [] encoding = NodeUcs2 ->
         LET odd == size % 2
             high == IF size - odd < 2 THEN 0 ELSE bytes[size - odd]
         IN IF high \in 216 .. 219 THEN <<2 + odd, 2 - odd>> ELSE <<odd, odd>>
    [] encoding \in {NodeBase64, NodeBase64Url} -> <<size % 3, IF size % 3 = 0 THEN 0 ELSE 3 - (size % 3)>>
    [] OTHER -> <<0, 0>>
NodeUnfinishedUtf8(bytes, size, back) ==
  LET byte == bytes[size - back + 1]
      need == 1 + WebUtf8Need(byte)
      isStarted == back = 1 \/ (IF back = 1 THEN TRUE ELSE bytes[size - back + 2] \in WebUtf8Range(byte))
  IN IF back > size \/ back > 3 THEN <<0, 0>>
     ELSE IF byte \in 128 .. 191 THEN NodeUnfinishedUtf8(bytes, size, back + 1)
     ELSE IF need > back /\ isStarted THEN <<back, need - back>> ELSE <<0, 0>>
