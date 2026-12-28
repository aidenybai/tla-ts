\* Encodings, https://encoding.spec.whatwg.org. A decoder is [name, rest, mode, isOutput], where rest
\* holds the octets that its next ones complete, and mode and isOutput are the state of ISO-2022-JP.
\* What it gives are code points, where -1 is an error.
EncodingLabels == HtmlTable(ConcatMap(EncodingList, LAMBDA x : [i \in DOMAIN x.labels |-> <<x.labels[i], x.name>>]), 1, 228)
EncodingNamed == HtmlTable([i \in DOMAIN EncodingList |-> <<EncodingList[i].name, EncodingList[i]>>], 1, 40)
EncodingGet(label) == LET key == WebLower(WebStrip(label)) IN IF key \in DOMAIN EncodingLabels THEN EncodingLabels[key] ELSE Absent
EncodingDigit(index, i) == EncodingDigits[SubSeq(index, i, i)]
EncodingPoint(index, pointer) ==
  IF pointer < 0 \/ 3 * pointer >= Len(index) THEN -1 ELSE
  LET v == 2704 * EncodingDigit(index, 3 * pointer + 1) + 52 * EncodingDigit(index, 3 * pointer + 2) + EncodingDigit(index, 3 * pointer + 3)
  IN IF v = 140607 THEN -1 ELSE IF v > 65535 THEN v + 65536 ELSE v
EncodingRange(pointer) ==
  LET i == CHOOSE i \in DOMAIN EncodingRanges : EncodingRanges[i][1] <= pointer /\ (i = Len(EncodingRanges) \/ EncodingRanges[i + 1][1] > pointer)
  IN IF pointer \in 39420..188999 \/ pointer > 1237575 THEN -1 ELSE IF pointer = 7457 THEN 59335 ELSE EncodingRanges[i][2] + pointer - EncodingRanges[i][1]

EncodingStart(name) == [name |-> name, rest |-> <<>>, mode |-> "ascii", isOutput |-> FALSE]
\* A decoder's step at i: how many octets it takes, or 0 where it needs more, and the code points.
EncodingTook(n, point) == [n |-> n, points |-> <<point>>]
EncodingPair(b, i, point) ==
  IF i = Len(b) THEN EncodingTook(0, -1) ELSE IF point # -1 THEN EncodingTook(2, point) ELSE EncodingTook(IF b[i + 1] < 128 THEN 1 ELSE 2, -1)
EncodingStepUtf8(b, i) ==
  LET need == WebUtf8Need(b[i])
      taken == WebUtf8Taken(b, i, 0, need)
  IN CASE need > 0 /\ taken = need -> EncodingTook(need + 1, UTF8Decode(b[i], SubSeq(b, i + 1, i + need)))
       [] need > 0 /\ i + taken = Len(b) -> EncodingTook(0, -1)
       [] OTHER -> EncodingTook(taken + 1, -1)
EncodingStepUtf16(b, i, isBig) ==
  LET Unit(j) == IF isBig THEN 256 * b[j] + b[j + 1] ELSE 256 * b[j + 1] + b[j] IN
  CASE i = Len(b) -> EncodingTook(0, -1)
    [] Unit(i) \notin 55296..57343 -> EncodingTook(2, Unit(i))
    [] Unit(i) >= 56320 -> EncodingTook(2, -1)
    [] i + 3 > Len(b) -> EncodingTook(0, -1)
    [] Unit(i + 2) \in 56320..57343 -> EncodingTook(4, 65536 + 1024 * (Unit(i) - 55296) + Unit(i + 2) - 56320)
    [] OTHER -> EncodingTook(2, -1)
EncodingStepBig5(b, i) ==
  LET c == b[i + 1]
      pointer == (b[i] - 129) * 157 + c - (IF c < 127 THEN 64 ELSE 98)
      isDouble == i < Len(b) /\ b[i] = 136 /\ pointer \in {1133, 1135, 1164, 1166}
      base == IF pointer < 1160 THEN 202 ELSE 234
  IN CASE b[i] \notin 129..254 -> EncodingTook(1, -1)
       [] isDouble -> [n |-> 2, points |-> <<base, IF pointer \in {1133, 1164} THEN 772 ELSE 780>>]
       [] OTHER -> EncodingPair(b, i, IF c \in 64..126 \cup 161..254 THEN EncodingPoint(EncodingIndexBIG5, pointer) ELSE -1)
EncodingStepEucKr(b, i) ==
  IF b[i] \notin 129..254 THEN EncodingTook(1, -1)
  ELSE EncodingPair(b, i, IF b[i + 1] \in 65..254 THEN EncodingPoint(EncodingIndexEUCKR, (b[i] - 129) * 190 + b[i + 1] - 65) ELSE -1)
EncodingStepShiftJis(b, i) ==
  LET c == b[i + 1]
      pointer == (b[i] - (IF b[i] < 160 THEN 129 ELSE 193)) * 188 + c - (IF c < 127 THEN 64 ELSE 65)
      point == IF c \notin 64..126 \cup 128..252 THEN -1 ELSE IF pointer \in 8836..10715 THEN 57344 - 8836 + pointer ELSE EncodingPoint(EncodingIndexJIS0208, pointer)
  IN CASE b[i] = 128 -> EncodingTook(1, 128)
       [] b[i] \in 161..223 -> EncodingTook(1, 65377 - 161 + b[i])
       [] b[i] \in 129..159 \cup 224..252 -> EncodingPair(b, i, point)
       [] OTHER -> EncodingTook(1, -1)
EncodingStepGb(b, i) ==
  LET c == b[i + 1]
      pointer == (b[i] - 129) * 190 + c - (IF c < 127 THEN 64 ELSE 65)
      range == EncodingRange((b[i] - 129) * 12600 + (c - 48) * 1260 + (b[i + 2] - 129) * 10 + b[i + 3] - 48)
  IN CASE b[i] = 128 -> EncodingTook(1, 8364)
       [] b[i] = 255 -> EncodingTook(1, -1)
       [] i = Len(b) -> EncodingTook(0, -1)
       [] c \notin 48..57 -> EncodingPair(b, i, IF c \in 64..126 \cup 128..254 THEN EncodingPoint(EncodingIndexGB18030, pointer) ELSE -1)
       [] i + 2 > Len(b) -> EncodingTook(0, -1)
       [] b[i + 2] \notin 129..254 -> EncodingTook(1, -1)
       [] i + 3 > Len(b) -> EncodingTook(0, -1)
       [] b[i + 3] \notin 48..57 -> EncodingTook(1, -1)
       [] OTHER -> EncodingTook(4, range)
EncodingStepEucJp(b, i) ==
  LET Point(index, j) == IF b[j] \in 161..254 /\ b[j + 1] \in 161..254 THEN EncodingPoint(index, (b[j] - 161) * 94 + b[j + 1] - 161) ELSE -1
      third == Point(EncodingIndexJIS0212, i + 1)
  IN CASE b[i] \notin {142, 143} \cup 161..254 -> EncodingTook(1, -1)
       [] i = Len(b) -> EncodingTook(0, -1)
       [] b[i] = 142 /\ b[i + 1] \in 161..223 -> EncodingTook(2, 65377 - 161 + b[i + 1])
       [] b[i] = 143 /\ b[i + 1] \in 161..254 ->
            IF i + 2 > Len(b) THEN EncodingTook(0, -1) ELSE IF third # -1 THEN EncodingTook(3, third) ELSE EncodingTook(IF b[i + 2] < 128 THEN 2 ELSE 3, -1)
       [] OTHER -> EncodingPair(b, i, Point(EncodingIndexJIS0208, i))
EncodingStepJp(d, b, i, isEnd) ==
  LET x == b[i]
      At(j) == IF j > Len(b) THEN -1 ELSE b[j]
      c == At(i + 1)
      e == At(i + 2)
      to == CASE c = 40 /\ e = 66 -> "ascii" [] c = 40 /\ e = 74 -> "roman" [] c = 40 /\ e = 73 -> "katakana" [] c = 36 /\ e \in {64, 66} -> "lead" [] OTHER -> ""
      isShort == c = -1 \/ (c \in {36, 40} /\ e = -1)
      Take(n, point) == [n |-> n, points |-> <<point>>, d |-> [d EXCEPT !.isOutput = FALSE]]
  IN CASE x = 27 /\ isShort /\ ~isEnd -> [n |-> 0, points |-> <<>>, d |-> d]
       [] x = 27 /\ to = "" -> Take(1, -1)
       [] x = 27 -> [n |-> 3, points |-> IF d.isOutput THEN <<-1>> ELSE <<>>, d |-> [d EXCEPT !.mode = to, !.isOutput = TRUE]]
       [] d.mode \in {"ascii", "roman"} ->
            Take(1, IF x \in {14, 15} \/ x > 127 THEN -1 ELSE IF d.mode = "roman" /\ x = 92 THEN 165 ELSE IF d.mode = "roman" /\ x = 126 THEN 8254 ELSE x)
       [] d.mode = "katakana" -> Take(1, IF x \in 33..95 THEN 65377 - 33 + x ELSE -1)
       [] x \notin 33..126 -> Take(1, -1)
       [] c = -1 -> IF isEnd THEN Take(1, -1) ELSE [n |-> 0, points |-> <<>>, d |-> d]
       [] c = 27 -> Take(1, -1)
       [] OTHER -> Take(2, IF c \in 33..126 THEN EncodingPoint(EncodingIndexJIS0208, (x - 33) * 94 + c - 33) ELSE -1)
EncodingStep(d, b, i, isEnd) ==
  CASE d.name = "ISO-2022-JP" -> EncodingStepJp(d, b, i, isEnd)
    [] d.name \in {"UTF-16LE", "UTF-16BE"} -> EncodingStepUtf16(b, i, d.name = "UTF-16BE")
    [] b[i] < 128 -> EncodingTook(1, b[i])
    [] d.name = "UTF-8" -> EncodingStepUtf8(b, i)
    [] d.name = "x-user-defined" -> EncodingTook(1, 63360 - 128 + b[i])
    [] d.name \in {"GBK", "gb18030"} -> EncodingStepGb(b, i)
    [] d.name = "Big5" -> EncodingStepBig5(b, i)
    [] d.name = "EUC-JP" -> EncodingStepEucJp(b, i)
    [] d.name = "Shift_JIS" -> EncodingStepShiftJis(b, i)
    [] d.name = "EUC-KR" -> EncodingStepEucKr(b, i)
    [] OTHER -> EncodingTook(1, EncodingPoint(EncodingIndexSingle, 128 * EncodingNamed[d.name].single + b[i] - 128))
EncodingRun(d, b, i, isEnd, acc) ==
  IF ChunkLen(acc) >= 0 /\ i > Len(b) THEN [points |-> ChunkValues(acc), d |-> [d EXCEPT !.rest = <<>>]]
  ELSE LET step == EncodingStep(d, b, i, isEnd) IN
       IF step.n = 0 THEN IF isEnd THEN [points |-> Append(ChunkValues(acc), -1), d |-> EncodingStart(d.name)]
                          ELSE [points |-> ChunkValues(acc), d |-> [d EXCEPT !.rest = SubSeq(b, i, Len(b))]]
       ELSE EncodingRun(IF d.name = "ISO-2022-JP" THEN step.d ELSE d, b, i + step.n, isEnd, WebFold(ChunkAppend, acc, step.points))
\* Decodes some octets, the last ones where isEnd is TRUE, into [points, d].
EncodingDecode(d, bytes, isEnd) ==
  LET b == d.rest \o bytes
      isPlain == d.name \notin {"ISO-2022-JP", "UTF-16LE", "UTF-16BE", "replacement"} /\ \A i \in DOMAIN b : b[i] < 128
  IN IF isPlain THEN [points |-> b, d |-> [d EXCEPT !.rest = <<>>]]
     ELSE IF d.name = "replacement" THEN [points |-> IF b = <<>> THEN <<>> ELSE <<-1>>, d |-> d] ELSE EncodingRun(d, b, 1, isEnd, NoChunks)
EncodingUnits(points) ==
  IF \A i \in DOMAIN points : points[i] \in 0..65535 THEN points ELSE CodePointsToUnits([i \in DOMAIN points |-> IF points[i] = -1 THEN 65533 ELSE points[i]])
\* The decode algorithm, for which a byte order mark counts more than the name.
EncodingSniff(bytes, name) ==
  LET Starts(mark) == Len(bytes) >= Len(mark) /\ SubSeq(bytes, 1, Len(mark)) = mark
  IN CASE Starts(<<239, 187, 191>>) -> [name |-> "UTF-8", skip |-> 3]
       [] Starts(<<254, 255>>) -> [name |-> "UTF-16BE", skip |-> 2]
       [] Starts(<<255, 254>>) -> [name |-> "UTF-16LE", skip |-> 2]
       [] OTHER -> [name |-> name, skip |-> 0]
EncodingText(bytes, name) ==
  LET sniffed == EncodingSniff(bytes, name)
  IN EncodingUnits(EncodingDecode(EncodingStart(sniffed.name), SubSeq(bytes, sniffed.skip + 1, Len(bytes)), TRUE).points)

\* The pointer of each code point in an index from its pointer first, but for those that Skip(_).
EncodingReverse(index, first, Skip(_)) ==
  LET pairs == SelectSeq([i \in 1..((Len(index) \div 3) - first) |-> <<EncodingPoint(index, first + i - 1), first + i - 1>>], LAMBDA x : x[1] # -1 /\ ~Skip(x[2]))
  IN HtmlTable(pairs, 1, Len(pairs))
EncodingFromBig5 ==
  (9552 :> 18991 @@ 9566 :> 18975 @@ 9569 :> 18977 @@ 9578 :> 18976 @@ 21313 :> 5512 @@ 21317 :> 5599) @@ EncodingReverse(EncodingIndexBIG5, 5024, LAMBDA p : FALSE)
EncodingFromEucKr == EncodingReverse(EncodingIndexEUCKR, 0, LAMBDA p : FALSE)
EncodingFromGb == EncodingReverse(EncodingIndexGB18030, 0, LAMBDA p : FALSE)
EncodingFromJis == EncodingReverse(EncodingIndexJIS0208, 0, LAMBDA p : FALSE)
EncodingFromShiftJis == EncodingReverse(EncodingIndexJIS0208, 0, LAMBDA p : p \in 8272..8835)
EncodingGbExtra ==
  59277 :> <<166, 217>> @@ 59278 :> <<166, 218>> @@ 59279 :> <<166, 219>> @@ 59280 :> <<166, 220>> @@ 59281 :> <<166, 221>> @@ 59282 :> <<166, 222>>
  @@ 59283 :> <<166, 223>> @@ 59284 :> <<166, 236>> @@ 59285 :> <<166, 237>> @@ 59286 :> <<166, 243>> @@ 59422 :> <<254, 89>> @@ 59430 :> <<254, 97>>
  @@ 59435 :> <<254, 102>> @@ 59436 :> <<254, 103>> @@ 59442 :> <<254, 109>> @@ 59459 :> <<254, 126>> @@ 59476 :> <<254, 144>> @@ 59492 :> <<254, 160>>
EncodingAt(table, point) == IF point \in DOMAIN table THEN table[point] ELSE -1
EncodingPutGb(point, isGbk) ==
  LET p == EncodingAt(EncodingFromGb, point)
      i == CHOOSE i \in DOMAIN EncodingRanges : EncodingRanges[i][2] <= point /\ (\A j \in DOMAIN EncodingRanges : EncodingRanges[j][2] <= point => EncodingRanges[j][2] <= EncodingRanges[i][2])
      r == IF point = 59335 THEN 7457 ELSE EncodingRanges[i][1] + point - EncodingRanges[i][2]
      trail == p % 190
  IN CASE point = 58853 -> <<>>
       [] isGbk /\ point = 8364 -> <<128>>
       [] point \in DOMAIN EncodingGbExtra -> EncodingGbExtra[point]
       [] p # -1 -> <<(p \div 190) + 129, trail + (IF trail < 63 THEN 64 ELSE 65)>>
       [] isGbk -> <<>>
       [] OTHER -> <<(r \div 12600) + 129, ((r % 12600) \div 1260) + 48, ((r % 1260) \div 10) + 129, (r % 10) + 48>>
\* The octets of a code point, or none where the encoding doesn't have it.
EncodingPut(name, point) ==
  LET big == EncodingAt(EncodingFromBig5, point)
      kr == EncodingAt(EncodingFromEucKr, point)
      wide == IF point = 8722 THEN 65293 ELSE point
      jp == EncodingAt(EncodingFromJis, wide)
      sj == EncodingAt(EncodingFromShiftJis, wide)
      at == {i \in 128..255 : EncodingPoint(EncodingIndexSingle, 128 * EncodingNamed[name].single + i - 128) = point}
  IN CASE point < 128 -> <<point>>
       [] name \in {"GBK", "gb18030"} -> EncodingPutGb(point, name = "GBK")
       [] name = "Big5" -> IF big = -1 THEN <<>> ELSE <<(big \div 157) + 129, (big % 157) + (IF big % 157 < 63 THEN 64 ELSE 98)>>
       [] name = "EUC-KR" -> IF kr = -1 THEN <<>> ELSE <<(kr \div 190) + 129, (kr % 190) + 65>>
       [] name \in {"EUC-JP", "Shift_JIS"} /\ point \in {165, 8254} -> <<IF point = 165 THEN 92 ELSE 126>>
       [] name = "EUC-JP" ->
            IF point \in 65377..65439 THEN <<142, point - 65377 + 161>> ELSE IF jp = -1 THEN <<>> ELSE <<(jp \div 94) + 161, (jp % 94) + 161>>
       [] name = "Shift_JIS" ->
            CASE point = 128 -> <<128>>
              [] point \in 65377..65439 -> <<point - 65377 + 161>>
              [] sj = -1 -> <<>>
              [] OTHER -> <<(sj \div 188) + (IF sj \div 188 < 31 THEN 129 ELSE 193), (sj % 188) + (IF sj % 188 < 63 THEN 64 ELSE 65)>>
       [] name = "x-user-defined" -> IF point \in 63360..63487 THEN <<point - 63360 + 128>> ELSE <<>>
       [] OTHER -> IF at = {} THEN <<>> ELSE <<CHOOSE i \in at : \A j \in at : i <= j>>
\* Here a negative number is a code point that the encoding doesn't have.
EncodingPutJp(points, i, mode, acc) ==
  LET point == points[i]
      wide == IF point = 8722 THEN 65293 ELSE IF point \in 65377..65439 THEN EncodingKatakana[point - 65376] ELSE point
      p == EncodingAt(EncodingFromJis, wide)
      isPlain == mode = "ascii" \/ (mode = "roman" /\ point \notin {92, 126})
  IN CASE i > Len(points) -> IF mode = "ascii" THEN acc ELSE acc \o <<27, 40, 66>>
       [] mode # "jis" /\ point \in {14, 15, 27} -> EncodingPutJp(points, i + 1, mode, acc \o <<-65533>>)
       [] point < 128 /\ isPlain -> EncodingPutJp(points, i + 1, mode, Append(acc, point))
       [] point < 128 -> EncodingPutJp(points, i, "ascii", acc \o <<27, 40, 66>>)
       [] point \in {165, 8254} -> 
            IF mode = "roman" THEN EncodingPutJp(points, i + 1, mode, Append(acc, IF point = 165 THEN 92 ELSE 126)) ELSE EncodingPutJp(points, i, "roman", acc \o <<27, 40, 74>>)
       [] p = -1 -> IF mode = "jis" THEN EncodingPutJp(points, i, "ascii", acc \o <<27, 40, 66>>) ELSE EncodingPutJp(points, i + 1, mode, acc \o <<-point>>)
       [] mode # "jis" -> EncodingPutJp(points, i, "jis", acc \o <<27, 36, 66>>)
       [] OTHER -> EncodingPutJp(points, i + 1, mode, acc \o <<(p \div 94) + 33, (p % 94) + 33>>)
EncodingOutput(name) == IF name \in {"replacement", "UTF-16LE", "UTF-16BE"} THEN "UTF-8" ELSE name
\* Encodes a string of scalar values, where Miss(_) gives the octets for a code point that the encoding doesn't have.
EncodingEncode(name, units, Miss(_)) ==
  LET to == EncodingOutput(name)
      One(point) == LET bytes == EncodingPut(to, point) IN IF bytes = <<>> THEN Miss(point) ELSE bytes
  IN CASE to = "UTF-8" -> WebUtf8Encode(units)
       [] to = "ISO-2022-JP" -> ConcatMap(EncodingPutJp(WebCodePoints(units), 1, "ascii", <<>>), LAMBDA x : IF x < 0 THEN Miss(-x) ELSE <<x>>)
       [] \A i \in DOMAIN units : units[i] < 128 -> units
       [] OTHER -> ConcatMap(WebCodePoints(units), One)

\* Encodes a string with a character reference for each code point that the encoding doesn't have.
EncodingHtml(name, units) == EncodingEncode(name, units, LAMBDA point : N("&#") \o IntUnits(point) \o N(";"))

\* The octets that a buffer source holds.
WebSourceBytes(s, v) ==
  LET view == StreamViewOf(s, v) IN
  IF O(s, v).class # "arrayBuffer" THEN (IF view.length = 0 THEN <<>> ELSE BufferBytes(s, view.buffer, view.offset, view.length))
  ELSE IF O(s, v).slots.detached THEN <<>> ELSE BufferBytes(s, v, 0, ArrayBufferByteLength(s, v))
WebIsSource(s, v) == IsObject(v) /\ O(s, v).class \in {"arrayBuffer", "typedArray", "dataView"}

\* The API (§7).
EncodingSetUp(s, this, a, Use(_)) ==
  LET name == EncodingGet(a[1].value)
      slots == [encoding |-> name, isFatal |-> a[2]["fatal"] = True, isBomIgnored |-> a[2]["ignoreBOM"] = True, decoder |-> EncodingStart(name), isBomSeen |-> FALSE, isStreaming |-> FALSE]
  IN IF name \in {Absent, "replacement"} THEN ThrowError(s, "RangeError") ELSE Use(SetSlots(s, this, slots))
EncodingFeed(s, this, bytes, isEnd) ==
  LET slots == Slots(s, this)
      r == EncodingDecode(slots.decoder, bytes, isEnd)
      isStart == ~slots.isBomIgnored /\ ~slots.isBomSeen /\ slots.encoding \in {"UTF-8", "UTF-16LE", "UTF-16BE"} /\ r.points # <<>>
      points == IF isStart /\ r.points[1] = 65279 THEN Tail(r.points) ELSE r.points
  IN IF slots.isFatal /\ (\E i \in DOMAIN r.points : r.points[i] = -1) THEN ThrowTypeError(s)
     ELSE Ok(SetSlots(s, this, [decoder |-> r.d, isBomSeen |-> slots.isBomSeen \/ isStart]), Str(EncodingUnits(points)))
TextDecoder_new(s, this, a) == EncodingSetUp(s, this, a, LAMBDA t : Ok(t, this))
TextDecoder_decode(s, this, a) ==
  LET slots == Slots(s, this)
      isMore == a[2]["stream"] = True
      s1 == IF slots.isStreaming THEN s ELSE SetSlots(s, this, [decoder |-> EncodingStart(slots.encoding), isBomSeen |-> FALSE])
      r == EncodingFeed(s1, this, IF a[1] = Absent THEN <<>> ELSE WebSourceBytes(s, a[1]), ~isMore)
  IN [r EXCEPT !.s = SetSlots(@, this, [isStreaming |-> isMore /\ ~IsAbrupt(r)])]
TextDecoderCommon_get_encoding(s, this) == Ok(s, Str(EncodingNamed[Slots(s, this).encoding].lower))
TextDecoderCommon_get_fatal(s, this) == Ok(s, Bool(Slots(s, this).isFatal))

\* The encoding that markup declares in its octets, or Absent (HTML §13.2.3.2).
EncodingBreaks == {9, 10, 12, 13, 32}
\* An attribute from a place, [name, value, next], where the name is Absent if there's none and next is 0 if the octets ran out.
EncodingAttribute(in, i) ==
  LET size == Len(in)
      at == WebSkip(in, i, EncodingBreaks \cup {47})
      end == WebFirstOf(in, EncodingBreaks \cup {47, 61, 62}, at + 1)
      equals == WebSkip(in, end, EncodingBreaks)
      from == WebSkip(in, equals + 1, EncodingBreaks)
      isQuoted == IF from > size THEN FALSE ELSE in[from] \in {34, 39}
      last == IF isQuoted THEN WebFirstOf(in, {in[from]}, from + 1) ELSE WebFirstOf(in, EncodingBreaks \cup {62}, from)
      name == WebLower(SubSeq(in, at, end - 1))
      Bare(next) == [name |-> name, value |-> <<>>, next |-> next]
  IN CASE at > size -> [name |-> Absent, next |-> 0]
       [] in[at] = 62 -> [name |-> Absent, next |-> at]
       [] end > size -> Bare(0)
       [] in[end] \in {47, 62} -> Bare(end)
       [] equals > size -> Bare(0)
       [] in[equals] # 61 -> Bare(equals)
       [] last > size -> Bare(0)
       [] OTHER -> [name |-> name, value |-> WebLower(SubSeq(in, IF isQuoted THEN from + 1 ELSE from, last - 1)), next |-> IF isQuoted THEN last + 1 ELSE last]
\* What a meta element's content names (§2.6.5).
EncodingOfContent(text, i) ==
  LET at == FetchFind(text, N("charset"), i)
      equals == WebSkip(text, at + 7, EncodingBreaks)
      from == WebSkip(text, equals + 1, EncodingBreaks)
      close == WebFirstOf(text, {text[from]}, from + 1)
  IN CASE at = 0 \/ equals > Len(text) -> Absent
       [] text[equals] # 61 -> EncodingOfContent(text, equals)
       [] from > Len(text) -> Absent
       [] text[from] \notin {34, 39} -> EncodingGet(SubSeq(text, from, WebFirstOf(text, EncodingBreaks \cup {59}, from) - 1))
       [] OTHER -> IF close > Len(text) THEN Absent ELSE EncodingGet(SubSeq(text, from + 1, close - 1))
\* Reads a meta element's attributes, whose charset is "" until one gives it.
EncodingOfMeta(in, i, seen, isPragma, needsPragma, charset) ==
  LET attr == EncodingAttribute(in, i)
      isNew == attr.name \notin seen
      named == EncodingOfContent(attr.value, 1)
      isContent == isNew /\ attr.name = N("content") /\ charset = "" /\ (IF attr.name = N("content") THEN named # Absent ELSE FALSE)
      isCharset == isNew /\ attr.name = N("charset")
      isMet == charset \notin {"", Absent} /\ (isPragma \/ ~needsPragma)
  IN IF attr.next = 0 THEN [next |-> 0, charset |-> Absent]
     ELSE IF attr.name = Absent THEN [next |-> attr.next, charset |-> IF isMet THEN charset ELSE Absent]
     ELSE EncodingOfMeta(in, attr.next, seen \cup {attr.name}, isPragma \/ (isNew /\ attr.name = N("http-equiv") /\ attr.value = N("content-type")),
                         IF isCharset THEN FALSE ELSE needsPragma \/ isContent,
                         IF isCharset THEN EncodingGet(attr.value) ELSE IF isContent THEN named ELSE charset)
EncodingAfterTag(in, i) == LET attr == EncodingAttribute(in, i) IN IF attr.next = 0 \/ attr.name = Absent THEN attr.next ELSE EncodingAfterTag(in, attr.next)
\* The scan ends after 1024 octets, or where the head does if that is later.
EncodingHeadTags == {N("html"), N("head"), N("title"), N("meta"), N("link"), N("base"), N("basefont"), N("bgsound"), N("script"), N("style"), N("noscript"), N("noframes")}
EncodingScan(in, i, isInHead) ==
  LET at == WebFirstOf(in, {60}, i)
      next == IF at < Len(in) THEN in[at + 1] ELSE 0
      isMeta == Len(in) >= at + 5 /\ (IF Len(in) >= at + 5 THEN WebLower(SubSeq(in, at + 1, at + 4)) = N("meta") /\ in[at + 5] \in (EncodingBreaks \cup {47}) ELSE FALSE)
      meta == EncodingOfMeta(in, at + 5, {}, FALSE, FALSE, "")
      isTag == WebIsAlpha(next) \/ (next = 47 /\ (IF at + 2 <= Len(in) THEN WebIsAlpha(in[at + 2]) ELSE FALSE))
      end == WebFirstOf(in, EncodingBreaks \cup {47, 62}, at + 2)
      name == WebLower(IF next = 47 THEN SubSeq(in, at + 2, end - 1) ELSE SubSeq(in, at + 1, end - 1))
      isStill == isInHead /\ (IF isTag THEN name \in EncodingHeadTags /\ ~(next = 47 /\ name \in {N("html"), N("head")}) ELSE TRUE)
      isComment == SubSeq(in, at, IntegerMin(at + 3, Len(in))) = N("<!--")
      close == FetchFind(in, N("-->"), at + 2)
      after == CASE isComment -> IF close = 0 THEN 0 ELSE close + 2
                 [] isMeta -> meta.next
                 [] isTag -> EncodingAfterTag(in, WebFirstOf(in, EncodingBreaks \cup {62}, at))
                 [] next \in {33, 47, 63} -> WebFirstOf(in, {62}, at)
                 [] OTHER -> at
  IN CASE at >= Len(in) \/ (at > 1024 /\ ~isInHead) \/ after \notin 1..Len(in) -> EncodingOfXml(in)
       [] isMeta /\ ~isComment -> IF meta.charset = Absent THEN EncodingScan(in, after + 1, isStill) ELSE IF meta.charset \in {"UTF-16BE", "UTF-16LE"} THEN "UTF-8" ELSE IF meta.charset = "x-user-defined" THEN "windows-1252" ELSE meta.charset
       [] OTHER -> EncodingScan(in, after + 1, isStill)
EncodingOfXml(in) ==
  LET end == WebFirstOf(in, {62}, 1)
      at == FetchFind(SubSeq(in, 1, IntegerMin(end - 1, Len(in))), N("encoding"), 1)
      equals == WebSkip(in, at + 8, 0..32)
      quote == WebSkip(in, equals + 1, 0..32)
      close == WebFirstOf(in, {in[quote]}, quote + 1)
      name == EncodingGet(SubSeq(in, quote + 1, close - 1))
  IN IF ~FetchStarts(in, N("<?xml")) \/ end > Len(in) \/ at = 0 THEN Absent ELSE IF in[equals] # 61 THEN Absent ELSE IF in[quote] \notin {34, 39} THEN Absent
     ELSE IF close > Len(in) THEN Absent ELSE IF name \in {"UTF-16BE", "UTF-16LE"} THEN "UTF-8" ELSE name
EncodingDeclared(bytes, isHtml) ==
  CASE FetchStarts(bytes, <<60, 0, 63, 0, 120, 0>>) -> "UTF-16LE" [] FetchStarts(bytes, <<0, 60, 0, 63, 0, 120>>) -> "UTF-16BE" [] isHtml -> EncodingScan(bytes, 1, TRUE) [] OTHER -> EncodingOfXml(bytes)

TextDecoderCommon_get_ignoreBOM(s, this) == Ok(s, Bool(Slots(s, this).isBomIgnored))
TextEncoderCommon_get_encoding(s, this) == Ok(s, SV("utf-8"))
TextEncoder_new(s, this, a) == Ok(s, this)
TextEncoder_encode(s, this, a) == LET made == StreamBytes(s, WebUtf8Encode(a[1].value)) IN Ok(made.s, made.v)
EncodingFit(units, i, room, acc) ==
  LET point == CodePointAt(units, i)
      bytes == UTF8Encode(point.cp)
  IN IF i >= Len(units) THEN [read |-> i, bytes |-> acc] ELSE IF Len(acc) + Len(bytes) > room THEN [read |-> i, bytes |-> acc]
     ELSE EncodingFit(units, i + point.count, room, acc \o bytes)
TextEncoder_encodeInto(s, this, a) ==
  LET view == StreamViewOf(s, a[2])
      fit == EncodingFit(a[1].value, 0, view.length, <<>>)
      o == OrdinaryObjectCreate(IF fit.bytes = <<>> THEN s ELSE SetBufferBytes(s, view.buffer, view.offset, fit.bytes), Intrinsic(s, "ObjectPrototype"))
  IN Ok(SetO(o.s, Val(o), WithDataProps(O(o.s, Val(o)), <<<<SV("read"), IntV(fit.read)>>, <<SV("written"), IntV(Len(fit.bytes))>>>>)), Val(o))

CodecStream(s, this, kind) == TransformFor(s, this, [kind |-> kind, op |-> "chunk", this |-> this], [kind |-> kind, op |-> "end", this |-> this])
TextDecoderStream_new(s, this, a) == EncodingSetUp(s, this, a, LAMBDA t : CodecStream(t, this, "decode"))
TextEncoderStream_new(s, this, a) == CodecStream(SetSlots(s, this, [held |-> <<>>]), this, "encode")
CodecPut(s, this, chunk) == TransformEnqueue(s, Slots(s, Slots(s, this).transform).controller, chunk)
CodecDecode(s, this, op, chunk) ==
  LET text == EncodingFeed(s, this, IF op = "end" THEN <<>> ELSE WebSourceBytes(s, chunk), op = "end")
  IN IF op = "chunk" /\ ~WebIsSource(s, chunk) THEN ThrowTypeError(s) ELSE IF IsAbrupt(text) THEN text
     ELSE IF Val(text).value = <<>> THEN Ok(text.s, Undefined) ELSE CodecPut(text.s, this, Val(text))
CodecEncode(s, this, op, chunk) ==
  LET text == IF op = "end" THEN Ok(s, EmptyStr) ELSE ToStr(s, chunk)
      units == Slots(s, this).held \o Val(text).value
      isHeld == op = "chunk" /\ units # <<>> /\ units[Len(units)] \in 55296..56319
      ready == IF isHeld THEN SubSeq(units, 1, Len(units) - 1) ELSE units
      made == StreamBytes(SetSlots(text.s, this, [held |-> IF isHeld THEN <<units[Len(units)]>> ELSE <<>>]), WebUtf8Encode(ToWellFormed(ready, 0, <<>>)))
  IN IF IsAbrupt(text) THEN text ELSE IF ready = <<>> THEN Ok(SetSlots(text.s, this, [held |-> units]), Undefined) ELSE CodecPut(made.s, this, made.v)
