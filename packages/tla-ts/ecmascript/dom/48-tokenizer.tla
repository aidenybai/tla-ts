\* Tokenization (HTML §13.2.5). The tokenizer only depends on tree construction between two tokens,
\* so HtmlNext gives the token that starts at a place in the input, the place after it, and the
\* state after it, one of "data", "rcdata", "rawtext", "script", "plaintext" and "cdata". A run of
\* characters is one token, whose kind is "space" where all are ASCII whitespace, "null" where it is
\* one U+0000, and otherwise "text", which starts with neither.
HtmlSpaces == {9, 10, 12, 13, 32}
HtmlIsAlnum(c) == WebIsAlpha(c) \/ (c >= 48 /\ c <= 57)
\* The first place from i on whose code unit is among some, or isn't, or else the input's end.
HtmlTo(in, i, stops) == IF i > Len(in) \/ in[i] \in stops THEN i ELSE HtmlTo(in, i + 1, stops)
HtmlPast(in, i, skipped) == IF i <= Len(in) /\ in[i] \in skipped THEN HtmlPast(in, i + 1, skipped) ELSE i
HtmlPastAlnum(in, i) == IF i <= Len(in) /\ HtmlIsAlnum(in[i]) THEN HtmlPastAlnum(in, i + 1) ELSE i
HtmlAt(in, i) == IF i > Len(in) THEN -1 ELSE in[i]
HtmlStarts(in, i, sought) == i + Len(sought) - 1 <= Len(in) /\ SubSeq(in, i, i + Len(sought) - 1) = sought
\* Whether the input at a place is an ASCII case-insensitive match for lowercase code units.
HtmlMatches(in, i, sought) == i + Len(sought) - 1 <= Len(in) /\ WebLower(SubSeq(in, i, i + Len(sought) - 1)) = sought
HtmlNoNull(units) == [i \in DOMAIN units |-> IF units[i] = 0 THEN 65533 ELSE units[i]]
HtmlSlice(in, i, end) == HtmlNoNull(SubSeq(in, i, end - 1))
HtmlName(in, i, end) == WebLower(HtmlSlice(in, i, end))
\* The input stream's preprocessing (§13.2.3.5), which normalizes newlines.
HtmlInput(units) ==
  IF 13 \notin Range(units) THEN units
  ELSE LET kept == SelectSeq([i \in DOMAIN units |-> IF units[i] = 10 /\ i > 1 /\ units[i - 1] = 13 THEN -1 ELSE units[i]], LAMBDA c : c # -1)
       IN [i \in DOMAIN kept |-> IF kept[i] = 13 THEN 10 ELSE kept[i]]

HtmlToken(token, pos, state) == [token |-> token, pos |-> pos, state |-> state]
HtmlEof(in, state) == HtmlToken([type |-> "eof"], Len(in) + 1, state)
HtmlText(data) ==
  [type |-> "chars", kind |-> IF data = <<0>> THEN "null" ELSE IF \A i \in DOMAIN data : data[i] \in HtmlSpaces THEN "space" ELSE "text", data |-> data]

\* Character references (§13.2.5.72 to §13.2.5.80), as the characters of the one at a place and the
\* place after it. Without a match, that is the ampersand alone, since the rest reads as itself.
HtmlUnitsOf(code) == IF code < 65536 THEN <<code>> ELSE <<55296 + (code - 65536) \div 1024, 56320 + ((code - 65536) % 1024)>>
HtmlWindows1252 ==
  (128 :> 8364) @@ (130 :> 8218) @@ (131 :> 402) @@ (132 :> 8222) @@ (133 :> 8230) @@ (134 :> 8224) @@ (135 :> 8225) @@ (136 :> 710)
  @@ (137 :> 8240) @@ (138 :> 352) @@ (139 :> 8249) @@ (140 :> 338) @@ (142 :> 381) @@ (145 :> 8216) @@ (146 :> 8217) @@ (147 :> 8220)
  @@ (148 :> 8221) @@ (149 :> 8226) @@ (150 :> 8211) @@ (151 :> 8212) @@ (152 :> 732) @@ (153 :> 8482) @@ (154 :> 353) @@ (155 :> 8250)
  @@ (156 :> 339) @@ (158 :> 382) @@ (159 :> 376)
HtmlDigit(c) == IF c <= 57 THEN c - 48 ELSE IF c <= 70 THEN c - 55 ELSE c - 87
HtmlIsDigit(c, base) == (c >= 48 /\ c <= 57) \/ (base = 16 /\ ((c >= 65 /\ c <= 70) \/ (c >= 97 /\ c <= 102)))
HtmlNumber(in, i, base, code) ==
  IF i <= Len(in) /\ HtmlIsDigit(in[i], base) THEN HtmlNumber(in, i + 1, base, IF code > 1114111 THEN code ELSE code * base + HtmlDigit(in[i]))
  ELSE [code |-> code, pos |-> IF HtmlAt(in, i) = 59 THEN i + 1 ELSE i]
HtmlLegacyLength(in, i, length, isAttribute) ==
  IF length < 2 THEN 0
  ELSE IF SubSeq(in, i, i + length - 1) \notin DOMAIN HtmlLegacyEntities THEN HtmlLegacyLength(in, i, length - 1, isAttribute)
  ELSE LET after == HtmlAt(in, i + length) IN IF isAttribute /\ (after = 61 \/ HtmlIsAlnum(after)) THEN 0 ELSE length
HtmlReference(in, i, isAttribute) ==
  LET next == HtmlAt(in, i + 1)
      base == IF HtmlAt(in, i + 2) \in {88, 120} THEN 16 ELSE 10
      digits == IF base = 16 THEN i + 3 ELSE i + 2
      end == HtmlPastAlnum(in, i + 1)
  IN CASE next = 35 /\ HtmlIsDigit(HtmlAt(in, digits), base) ->
            LET number == HtmlNumber(in, digits, base, 0)
                code == number.code
            IN [data |-> IF code = 0 \/ code > 1114111 \/ (code >= 55296 /\ code <= 57343) THEN <<65533>>
                         ELSE IF code \in DOMAIN HtmlWindows1252 THEN <<HtmlWindows1252[code]>> ELSE HtmlUnitsOf(code),
                pos |-> number.pos]
       [] HtmlIsAlnum(next) ->
            IF HtmlAt(in, end) = 59 /\ SubSeq(in, i + 1, end - 1) \in DOMAIN HtmlEntities
            THEN [data |-> HtmlEntities[SubSeq(in, i + 1, end - 1)], pos |-> end + 1]
            ELSE LET length == HtmlLegacyLength(in, i + 1, IntegerMin(end - i - 1, HtmlLongestLegacy), isAttribute)
                 IN IF length = 0 THEN [data |-> <<38>>, pos |-> i + 1]
                    ELSE [data |-> HtmlLegacyEntities[SubSeq(in, i + 1, i + length)], pos |-> i + length + 1]
       [] OTHER -> [data |-> <<38>>, pos |-> i + 1]
HtmlValue(units) == IF 38 \in Range(units) THEN HtmlValueFrom(units, 1, <<>>) ELSE HtmlNoNull(units)
HtmlValueFrom(units, i, acc) ==
  IF i > Len(units) THEN acc
  ELSE IF units[i] = 38 THEN LET reference == HtmlReference(units, i, TRUE) IN HtmlValueFrom(units, reference.pos, acc \o reference.data)
  ELSE LET end == HtmlTo(units, i, {38}) IN HtmlValueFrom(units, end, acc \o HtmlSlice(units, i, end))

\* Tags (§13.2.5.8 and §13.2.5.32 to §13.2.5.40). HtmlTagOf is a known tag's name as a string.
HtmlTagOf(name) == IF name \in DOMAIN HtmlTags THEN HtmlTags[name] ELSE ""
HtmlTag(in, i, isEnd, state) ==
  LET end == HtmlTo(in, i, {9, 10, 12, 32, 47, 62})
      name == HtmlName(in, i, end)
  IN HtmlTagRest(in, end, [type |-> IF isEnd THEN "end" ELSE "start", name |-> name, tag |-> HtmlTagOf(name)], <<>>, state)
HtmlTagRest(in, from, tag, attrs, state) ==
  LET i == HtmlPast(in, from, {9, 10, 12, 32})
      c == HtmlAt(in, i)
  IN CASE c = -1 -> HtmlEof(in, state)
       [] c = 62 -> HtmlToken(tag @@ [attrs |-> attrs, isSelfClosing |-> FALSE], i + 1, "data")
       [] c = 47 /\ HtmlAt(in, i + 1) = 62 -> HtmlToken(tag @@ [attrs |-> attrs, isSelfClosing |-> TRUE], i + 2, "data")
       [] c = 47 -> HtmlTagRest(in, i + 1, tag, attrs, state)
       [] OTHER ->
            LET end == HtmlTo(in, i + 1, {9, 10, 12, 32, 47, 61, 62})
                name == HtmlName(in, i, end)
                equals == HtmlPast(in, end, {9, 10, 12, 32})
                start == HtmlPast(in, equals + 1, {9, 10, 12, 32})
                quote == HtmlAt(in, start)
                isQuoted == quote \in {34, 39}
                stop == IF isQuoted THEN HtmlTo(in, start + 1, {quote}) ELSE HtmlTo(in, start, {9, 10, 12, 32, 62})
                With(value) == IF \E k \in DOMAIN attrs : attrs[k].name = name THEN attrs ELSE Append(attrs, [name |-> name, value |-> value])
            IN IF HtmlAt(in, equals) # 61 THEN HtmlTagRest(in, end, tag, With(<<>>), state)
               ELSE IF stop > Len(in) THEN HtmlEof(in, state)
               ELSE IF isQuoted THEN HtmlTagRest(in, stop + 1, tag, With(HtmlValue(SubSeq(in, start + 1, stop - 1))), state)
               ELSE HtmlTagRest(in, stop, tag, With(HtmlValue(SubSeq(in, start, stop - 1))), state)

\* Comments (§13.2.5.41 to §13.2.5.52), the place of whose end is that of "-->" or "--!>".
HtmlComment(data) == [type |-> "comment", data |-> data]
HtmlBogus(in, i) == LET end == HtmlTo(in, i, {62}) IN HtmlToken(HtmlComment(HtmlSlice(in, i, end)), IntegerMin(end, Len(in)) + 1, "data")
HtmlCommentEnd(in, i) ==
  LET at == HtmlTo(in, i, {45}) IN
  IF at > Len(in) \/ HtmlStarts(in, at, <<45, 45, 62>>) \/ HtmlStarts(in, at, <<45, 45, 33, 62>>) THEN at ELSE HtmlCommentEnd(in, at + 1)
HtmlCommentAt(in, i) ==
  LET end == HtmlCommentEnd(in, i)
      length == Len(in)
      last == CASE length - 2 >= i /\ HtmlStarts(in, length - 2, <<45, 45, 33>>) -> length - 2
                [] length - 1 >= i /\ HtmlStarts(in, length - 1, <<45, 45>>) -> length - 1
                [] length >= i /\ in[length] = 45 -> length
                [] OTHER -> length + 1
  IN CASE HtmlAt(in, i) = 62 -> HtmlToken(HtmlComment(<<>>), i + 1, "data")
       [] HtmlStarts(in, i, <<45, 62>>) -> HtmlToken(HtmlComment(<<>>), i + 2, "data")
       [] end > length -> HtmlToken(HtmlComment(HtmlSlice(in, i, last)), length + 1, "data")
       [] OTHER -> HtmlToken(HtmlComment(HtmlSlice(in, i, end)), end + (IF in[end + 2] = 62 THEN 3 ELSE 4), "data")

\* Doctypes (§13.2.5.53 to §13.2.5.68), whose missing parts are Absent.
HtmlDoctype(in, pos, name, publicId, systemId, isQuirks) ==
  HtmlToken([type |-> "doctype", name |-> name, publicId |-> publicId, systemId |-> systemId, isQuirks |-> isQuirks], pos, "data")
HtmlDoctypeEnd(in, i, name, publicId, systemId, isQuirks) ==
  HtmlDoctype(in, IntegerMin(HtmlTo(in, i, {62}), Len(in)) + 1, name, publicId, systemId, isQuirks)
HtmlDoctypeAt(in, from) ==
  LET i == HtmlPast(in, from, {9, 10, 12, 32})
      end == HtmlTo(in, i, {9, 10, 12, 32, 62})
      name == HtmlName(in, i, end)
      next == HtmlPast(in, end, {9, 10, 12, 32})
  IN CASE HtmlAt(in, i) \in {-1, 62} -> HtmlDoctypeEnd(in, i, Absent, Absent, Absent, TRUE)
       [] HtmlAt(in, next) \in {-1, 62} -> HtmlDoctypeEnd(in, next, name, Absent, Absent, HtmlAt(in, next) = -1)
       [] HtmlMatches(in, next, N("public")) -> HtmlDoctypeId(in, next + 6, name, Absent, TRUE)
       [] HtmlMatches(in, next, N("system")) -> HtmlDoctypeId(in, next + 6, name, Absent, FALSE)
       [] OTHER -> HtmlDoctypeEnd(in, next, name, Absent, Absent, TRUE)
HtmlDoctypeId(in, from, name, publicId, isPublic) ==
  LET i == HtmlPast(in, from, {9, 10, 12, 32})
      quote == HtmlAt(in, i)
      end == HtmlTo(in, i + 1, {quote, 62})
      id == HtmlSlice(in, i + 1, end)
      next == HtmlPast(in, end + 1, {9, 10, 12, 32})
  IN CASE quote \notin {34, 39} -> HtmlDoctypeEnd(in, i, name, publicId, Absent, TRUE)
       [] HtmlAt(in, end) # quote -> HtmlDoctypeEnd(in, end, name, IF isPublic THEN id ELSE publicId, IF isPublic THEN Absent ELSE id, TRUE)
       [] isPublic -> IF HtmlAt(in, next) = 62 THEN HtmlDoctypeEnd(in, next, name, id, Absent, FALSE) ELSE HtmlDoctypeId(in, next, name, id, FALSE)
       [] OTHER -> HtmlDoctypeEnd(in, next, name, publicId, id, next > Len(in))

\* Processing instructions (§13.2.5.72), which start with "?" at a place.
HtmlInstruction(in, i, state) ==
  LET end == HtmlTargetEnd(in, i + 1)
      target == SubSeq(in, i + 1, end - 1)
      start == HtmlPast(in, end, {9, 10, 12, 32})
      stop == HtmlTo(in, start, {62})
      last == IF stop > start /\ in[stop - 1] = 63 THEN stop - 1 ELSE stop
  IN CASE HtmlAt(in, i + 1) = -1 -> HtmlEof(in, state)
       [] ~WebIsAlpha(in[i + 1]) /\ in[i + 1] # 95 -> HtmlBogus(in, i)
       [] end > Len(in) -> HtmlEof(in, state)
       [] in[end] \notin {9, 10, 12, 32, 62, 63} \/ WebLower(target) \in {N("xml"), N("xml-stylesheet")} -> HtmlBogus(in, i)
       [] stop > Len(in) -> HtmlEof(in, state)
       [] OTHER -> HtmlToken([type |-> "instruction", piTarget |-> target, data |-> SubSeq(in, start, last - 1)], stop + 1, "data")
HtmlTargetEnd(in, i) == IF i <= Len(in) /\ (HtmlIsAlnum(in[i]) \/ in[i] \in {45, 95}) THEN HtmlTargetEnd(in, i + 1) ELSE i

\* Whether an appropriate end tag, that of the last start tag, starts at a place.
HtmlIsEnd(in, i, last) == last # <<>> /\ HtmlAt(in, i + 1) = 47 /\ HtmlMatches(in, i + 2, last) /\ HtmlAt(in, i + 2 + Len(last)) \in {9, 10, 12, 32, 47, 62}
\* The end of a script's text (§13.2.5.15 to §13.2.5.31), where depth is 1 within "<!--", and 2
\* within a script tag in that.
HtmlIsScript(in, i) == HtmlMatches(in, i, N("script")) /\ HtmlAt(in, i + 6) \in {9, 10, 12, 32, 47, 62}
HtmlScriptEnd(in, i, last, depth) ==
  LET at == HtmlTo(in, i, IF depth = 0 THEN {60} ELSE {60, 62}) IN
  CASE at > Len(in) -> at
    [] in[at] = 62 -> HtmlScriptEnd(in, at + 1, last, IF in[at - 1] = 45 /\ in[at - 2] = 45 THEN 0 ELSE depth)
    [] depth < 2 /\ HtmlIsEnd(in, at, last) -> at
    [] depth = 0 /\ HtmlStarts(in, at, <<60, 33, 45, 45>>) -> HtmlScriptEnd(in, at + 4, last, 1)
    [] depth = 1 /\ HtmlIsScript(in, at + 1) -> HtmlScriptEnd(in, at + 8, last, 2)
    [] depth = 2 /\ HtmlAt(in, at + 1) = 47 /\ HtmlIsScript(in, at + 2) -> HtmlScriptEnd(in, at + 9, last, 1)
    [] OTHER -> HtmlScriptEnd(in, at + 1, last, depth)
HtmlRawEnd(in, i, last, stops) ==
  LET at == HtmlTo(in, i, stops) IN IF at > Len(in) \/ in[at] # 60 \/ HtmlIsEnd(in, at, last) THEN at ELSE HtmlRawEnd(in, at + 1, last, stops)
HtmlCdataEnd(in, i) ==
  LET at == HtmlTo(in, i, {0, 93}) IN IF at > Len(in) \/ in[at] = 0 \/ HtmlStarts(in, at, <<93, 93, 62>>) THEN at ELSE HtmlCdataEnd(in, at + 1)

\* The run of characters from a place to an end, or its whitespace where it starts with some.
HtmlRun(in, i, end, state) ==
  LET spaces == HtmlPast(in, i, HtmlSpaces)
      stop == IF spaces > i THEN IntegerMin(spaces, end) ELSE end
  IN HtmlToken([type |-> "chars", kind |-> IF spaces > i THEN "space" ELSE "text", data |-> SubSeq(in, i, stop - 1)], stop, state)
HtmlRaw(in, i, end, state) == HtmlToken([type |-> "chars", kind |-> "text", data |-> HtmlSlice(in, i, end)], end, state)
HtmlNext(in, i, state, last, isForeign) ==
  IF i > Len(in) THEN HtmlEof(in, state) ELSE
  LET c == in[i]
      next == HtmlAt(in, i + 1)
      reference == HtmlReference(in, i, FALSE)
  IN CASE state \in {"data", "rcdata"} /\ c = 38 -> HtmlToken(HtmlText(reference.data), reference.pos, state)
       [] state = "data" ->
            CASE c = 0 -> HtmlToken(HtmlText(<<0>>), i + 1, state)
              [] c # 60 -> HtmlRun(in, i, HtmlTo(in, i, {0, 38, 60}), state)
              [] WebIsAlpha(next) -> HtmlTag(in, i + 1, FALSE, state)
              [] next = 47 ->
                   LET first == HtmlAt(in, i + 2) IN
                   CASE WebIsAlpha(first) -> HtmlTag(in, i + 2, TRUE, state)
                     [] first = 62 -> HtmlNext(in, i + 3, state, last, isForeign)
                     [] first = -1 -> HtmlToken(HtmlText(<<60, 47>>), i + 2, state)
                     [] OTHER -> HtmlBogus(in, i + 2)
              [] next = 33 ->
                   CASE HtmlStarts(in, i + 2, <<45, 45>>) -> HtmlCommentAt(in, i + 4)
                     [] HtmlMatches(in, i + 2, N("doctype")) -> HtmlDoctypeAt(in, i + 9)
                     [] isForeign /\ HtmlStarts(in, i + 2, N("[CDATA[")) -> HtmlNext(in, i + 9, "cdata", last, isForeign)
                     [] OTHER -> HtmlBogus(in, i + 2)
              [] next = 63 -> HtmlInstruction(in, i + 1, state)
              [] OTHER -> HtmlToken(HtmlText(<<60>>), i + 1, state)
       [] state = "plaintext" ->
            IF c = 0 THEN HtmlToken(HtmlText(<<65533>>), i + 1, state) ELSE HtmlRun(in, i, HtmlTo(in, i, {0}), state)
       [] state = "cdata" ->
            CASE c = 0 -> HtmlToken(HtmlText(<<0>>), i + 1, state)
              [] HtmlStarts(in, i, <<93, 93, 62>>) -> HtmlNext(in, i + 3, "data", last, isForeign)
              [] OTHER -> HtmlRun(in, i, HtmlCdataEnd(in, i), state)
       [] c = 60 /\ HtmlIsEnd(in, i, last) -> HtmlTag(in, i + 2, TRUE, state)
       [] state = "script" -> HtmlRaw(in, i, HtmlScriptEnd(in, i, last, 0), state)
       [] state = "rcdata" -> HtmlRaw(in, i, HtmlRawEnd(in, i, last, {38, 60}), state)
       [] OTHER -> HtmlRaw(in, i, HtmlRawEnd(in, i, last, {60}), state)
