\* WebVTT (https://w3c.github.io/webvtt/). A cue's settings are its slots of the same names, whose region is a number of a region while a
\* file is read, 0 for none.
VttCue ==
  [track |-> Null, order |-> 0, isActive |-> FALSE, id |-> EmptyStr, pauseOnExit |-> False, start |-> PosZero, end |-> PosZero, text |-> EmptyStr, region |-> Null, vertical |-> EmptyStr, snapToLines |-> True,
   line |-> SV("auto"), lineAlign |-> SV("start"), position |-> SV("auto"), positionAlign |-> SV("auto"), size |-> IntV(100), align |-> SV("center")]
VttRegion ==
  [id |-> EmptyStr, width |-> IntV(100), lines |-> IntV(3), regionAnchorX |-> IntV(0), regionAnchorY |-> IntV(100), viewportAnchorX |-> IntV(0), viewportAnchorY |-> IntV(100), scroll |-> EmptyStr]
\* The parser algorithm (§6.1), which gives a file's cues, and its regions, or Absent for one with no signature. It goes through the lines.
VttRead(units) ==
  LET own == IF units = <<>> THEN units ELSE IF units[1] = 65279 THEN Tail(units) ELSE units
      Kept(i) == CASE own[i] = 0 -> <<65533>> [] own[i] = 13 -> <<10>> [] own[i] = 10 -> IF i > 1 THEN IF own[i - 1] = 13 THEN <<>> ELSE <<10>> ELSE <<10>> [] OTHER -> <<own[i]>>
      isPlain == {0, 13} \cap Range(own) = {}
      text == IF isPlain THEN own ELSE ConcatMap([i \in DOMAIN own |-> i] \o <<>>, Kept)
      lines == WebSplitOn(text, 10)
      isSigned == IF Len(text) < 6 THEN FALSE ELSE SubSeq(text, 1, 6) = N("WEBVTT") /\ (IF Len(text) = 6 THEN TRUE ELSE text[7] \in {9, 10, 32})
      header == VttBlock(lines, 2, VttBlockStart, TRUE, FALSE, <<>>)
      first == IF lines[2] = <<>> THEN 3 ELSE header.at
  IN IF ~isSigned THEN Absent ELSE IF Len(lines) < 2 THEN [cues |-> <<>>, regions |-> <<>>] ELSE VttBlocks(lines, first, [cues |-> <<>>, regions |-> <<>>])
VttBlocks(lines, i, file) ==
  LET block == VttBlock(lines, i, VttBlockStart, FALSE, file.cues # <<>>, file.regions)
      next == [cues |-> IF block.cue = Absent THEN file.cues ELSE Append(file.cues, [block.cue EXCEPT !.text = Str(block.buffer)]),
               regions |-> IF block.type = "region" THEN Append(file.regions, VttRegionOf(block.buffer)) ELSE file.regions]
  IN IF i > Len(lines) THEN file ELSE IF lines[i] = <<>> THEN VttBlocks(lines, i + 1, file)
     ELSE IF Len(next.cues) + Len(next.regions) = 0 THEN VttBlocks(lines, block.at, file) ELSE VttBlocks(lines, block.at, next)
\* Collects a block from a line on.
VttBlockStart == [at |-> 0, count |-> 0, buffer |-> <<>>, cue |-> Absent, type |-> "none", hasArrow |-> FALSE]
VttBlock(lines, i, block, isHeader, isAfterCue, regions) ==
  LET line == lines[i]
      count == block.count + 1
      cue == VttTimed(line, regions)
      isStart == ~isHeader /\ (count = 1 \/ (count = 2 /\ ~block.hasArrow))
      word == IF FetchStarts(block.buffer, N("STYLE")) THEN "style" ELSE IF FetchStarts(block.buffer, N("REGION")) THEN "region" ELSE "none"
      type == IF isHeader \/ count # 2 \/ isAfterCue \/ block.cue # Absent \/ word = "none" THEN "none"
              ELSE IF WebStrip(WebFrom(block.buffer, IF word = "style" THEN 6 ELSE 7)) = <<>> THEN word ELSE "none"
      buffer == IF type # "none" THEN <<>> ELSE block.buffer
      begun == [block EXCEPT !.count = count, !.hasArrow = TRUE, !.cue = IF cue = Absent THEN Absent ELSE [cue EXCEPT !.id = Str(block.buffer)], !.buffer = IF cue = Absent THEN @ ELSE <<>>]
      added == [block EXCEPT !.count = count, !.type = IF type = "none" THEN @ ELSE type, !.buffer = IF buffer = <<>> THEN line ELSE buffer \o <<10>> \o line]
  IN IF i > Len(lines) THEN [block EXCEPT !.at = i]
     ELSE IF FetchFind(line, <<45, 45, 62>>, 1) # 0 THEN IF isStart THEN VttBlock(lines, i + 1, begun, isHeader, isAfterCue, regions) ELSE [block EXCEPT !.at = i]
     ELSE IF line = <<>> THEN [block EXCEPT !.at = i + 1] ELSE VttBlock(lines, i + 1, added, isHeader, isAfterCue, regions)
\* A percentage as a number's value, or Absent (§6.2).
VttPercent(text) ==
  LET number == SubSeq(text, 1, Len(text) - 1)
      parts == WebSplitOn(number, 46)
      isGood == Len(parts) <= 2 /\ \A i \in DOMAIN parts : parts[i] # <<>> /\ \A j \in DOMAIN parts[i] : parts[i][j] \in 48..57
      value == WebParseFloat(number)
  IN IF Len(text) < 2 THEN Absent ELSE IF text[Len(text)] # 37 \/ ~isGood THEN Absent ELSE IF NumLess(NumFromInt(100), value) THEN Absent ELSE Num(value)
\* The settings of a text, each <<name, value>>.
VttSettings(text) ==
  LET words == WebSplit(text, 1, 1, <<>>)
      Colon(word) == WebFirstOf(word, {58}, 1)
      good == SelectSeq(words, LAMBDA word : Colon(word) > 1 /\ Colon(word) < Len(word))
  IN [i \in DOMAIN good |-> <<SubSeq(good[i], 1, Colon(good[i]) - 1), WebFrom(good[i], Colon(good[i]) + 1)>>] \o <<>>
VttPair(value) == LET comma == WebFirstOf(value, {44}, 1) IN <<SubSeq(value, 1, comma - 1), IF comma > Len(value) THEN Absent ELSE WebFrom(value, comma + 1)>>
VttRegionOf(text) ==
  LET Step(region, setting) ==
        LET name == setting[1]
            value == setting[2]
            pair == VttPair(value)
            width == VttPercent(value)
            first == VttPercent(pair[1])
            second == IF pair[2] = Absent THEN Absent ELSE VttPercent(pair[2])
        IN CASE name = N("id") -> [region EXCEPT !.id = Str(value)]
             [] name = N("width") -> IF width = Absent THEN region ELSE [region EXCEPT !.width = width]
             [] name = N("lines") -> IF \E i \in DOMAIN value : value[i] \notin 48..57 THEN region ELSE [region EXCEPT !.lines = Num(StrToNum(value))]
             [] name = N("regionanchor") -> IF first = Absent \/ second = Absent THEN region ELSE [region EXCEPT !.regionAnchorX = first, !.regionAnchorY = second]
             [] name = N("viewportanchor") -> IF first = Absent \/ second = Absent THEN region ELSE [region EXCEPT !.viewportAnchorX = first, !.viewportAnchorY = second]
             [] name = N("scroll") -> IF value = N("up") THEN [region EXCEPT !.scroll = SV("up")] ELSE region
             [] OTHER -> region
  IN WebFold(Step, VttRegion, VttSettings(text))
\* A timestamp from a place on, as [time, at], or Absent (§6.3).
VttTime(units, i) ==
  LET one == WebDigitsEnd(units, i)
      two == WebDigitsEnd(units, one + 1)
      three == WebDigitsEnd(units, two + 1)
      At(place, code) == IF place > Len(units) THEN FALSE ELSE units[place] = code
      hasHours == one - i # 2 \/ At(two, 58) \/ (IF one - i = 2 THEN units[i] > 53 ELSE TRUE)
      point == IF hasHours THEN three ELSE two
      end == WebDigitsEnd(units, point + 1)
      Of(from, to) == StrToNum(SubSeq(units, from, to - 1))
      minutes == IF hasHours THEN Of(one + 1, two) ELSE Of(i, one)
      seconds == IF hasHours THEN Of(two + 1, three) ELSE Of(one + 1, two)
      hours == IF hasHours THEN Of(i, one) ELSE PosZero
      most == NumFromInt(59)
      whole == NumAdd(NumAdd(NumMul(hours, NumFromInt(3600)), NumMul(minutes, NumFromInt(60))), seconds)
  IN IF i > Len(units) \/ one = i \/ ~At(one, 58) THEN Absent ELSE IF two - one # 3 THEN Absent
     ELSE IF hasHours /\ (~At(two, 58) \/ three - two # 3) THEN Absent ELSE IF ~At(point, 46) THEN Absent ELSE IF end - point # 4 THEN Absent
     ELSE IF NumLess(most, minutes) \/ NumLess(most, seconds) THEN Absent ELSE [time |-> NumAdd(whole, NumDivide(Of(point + 1, end), NumFromInt(1000))), at |-> end]
\* The cue that a line's timings and settings start, or Absent.
VttTimed(line, regions) ==
  LET start == VttTime(line, WebSkipSpace(line, 1))
      arrow == WebSkipSpace(line, start.at)
      end == VttTime(line, WebSkipSpace(line, arrow + 3))
      Step(cue, setting) ==
        LET name == setting[1]
            value == setting[2]
            pair == VttPair(value)
            number == pair[1]
            found == {i \in DOMAIN regions : regions[i].id = Str(value)}
            percent == VttPercent(IF name = N("size") THEN value ELSE number)
            isPercent == IF number = <<>> THEN FALSE ELSE number[Len(number)] = 37
            digits == {48, 49, 50, 51, 52, 53, 54, 55, 56, 57}
            points == {i \in DOMAIN number : number[i] = 46}
            isNumber == /\ \A i \in DOMAIN number : number[i] \in digits \cup {45, 46} /\ (number[i] = 45 => i = 1)
                        /\ \A i \in points : points = {i} /\ i > 1 /\ i < Len(number) /\ (IF i > 1 /\ i < Len(number) THEN number[i - 1] \in digits /\ number[i + 1] \in digits ELSE FALSE)
            parsed == WebParseFloat(number)
            place == IF Range(number) \cap digits = {} THEN Absent ELSE IF isPercent THEN percent ELSE IF ~isNumber \/ parsed = Absent THEN Absent ELSE Num(NumAdd(parsed, PosZero))
        IN CASE name = N("region") -> [cue EXCEPT !.region = IF found = {} THEN 0 ELSE CHOOSE i \in found : \A j \in found : j <= i]
             [] name = N("vertical") -> IF value \notin {N("rl"), N("lr")} THEN cue ELSE [cue EXCEPT !.vertical = Str(value), !.region = 0]
             [] name = N("line") ->
                  IF place = Absent \/ pair[2] \notin {Absent, N("start"), N("center"), N("end")} THEN cue
                  ELSE [cue EXCEPT !.lineAlign = IF pair[2] = Absent THEN @ ELSE Str(pair[2]), !.line = place, !.snapToLines = Bool(~isPercent), !.region = 0]
             [] name = N("position") ->
                  IF percent = Absent \/ pair[2] \notin {Absent, N("line-left"), N("center"), N("line-right")} THEN cue
                  ELSE [cue EXCEPT !.positionAlign = IF pair[2] = Absent THEN @ ELSE Str(pair[2]), !.position = percent]
             [] name = N("size") -> IF percent = Absent THEN cue ELSE [cue EXCEPT !.size = percent, !.region = IF percent = IntV(100) THEN @ ELSE 0]
             [] name = N("align") -> IF value \notin {N("start"), N("center"), N("end"), N("left"), N("right")} THEN cue ELSE [cue EXCEPT !.align = Str(value)]
             [] OTHER -> cue
  IN IF start = Absent THEN Absent ELSE IF arrow + 2 > Len(line) THEN Absent ELSE IF SubSeq(line, arrow, arrow + 2) # <<45, 45, 62>> \/ end = Absent THEN Absent
     ELSE WebFold(Step, [VttCue EXCEPT !.start = start.time, !.end = end.time, !.region = 0], VttSettings(WebFrom(line, end.at)))
\* The objects of a file's cues, as [s, v].
VttMake(s, file) ==
  LET Region(acc, region) == LET one == WebAlloc(acc.s, "VTTRegion", region) IN [s |-> one.s, v |-> Append(acc.v, one.v)]
      regions == WebFold(Region, [s |-> s, v |-> <<>>], file.regions)
      Cue(acc, cue) == LET one == WebAlloc(acc.s, "VTTCue", [cue EXCEPT !.region = IF @ = 0 THEN Null ELSE regions.v[@]]) IN [s |-> one.s, v |-> Append(acc.v, one.v)]
  IN IF file = Absent THEN [s |-> s, v |-> <<>>] ELSE WebFold(Cue, [s |-> regions.s, v |-> <<>>], file.cues)

\* Cue text (§6.4 and §6.5), whose DOM tree its parser builds as it goes. A list of open nodes has an entry [el, name] each.
VttData(text, i, acc) ==
  LET next == WebFirstOf(text, {38, 60}, i)
      reference == HtmlReference(text, next, FALSE)
      whole == acc \o SubSeq(text, i, next - 1)
  IN IF next > Len(text) THEN [data |-> whole, at |-> next] ELSE IF text[next] = 60 THEN [data |-> whole, at |-> next] ELSE VttData(text, reference.pos, whole \o reference.data)
VttClasses(text, i, acc) ==
  LET end == WebFirstOf(text, {9, 10, 12, 32, 46}, i)
      list == IF end = i THEN acc ELSE Append(acc, SubSeq(text, i, end - 1))
  IN IF end > Len(text) THEN [list |-> list, at |-> end] ELSE IF text[end] = 46 THEN VttClasses(text, end + 1, list) ELSE [list |-> list, at |-> end]
VttTagNames == {N("c"), N("i"), N("b"), N("u"), N("ruby"), N("rt"), N("v"), N("lang")}
VttBuild(s, text, i, open, langs) ==
  LET top == open[Len(open)]
      doc == O(s, top.el).slots.doc
      data == VttData(text, i, <<>>)
      node == WebNewText(s, doc, data.data)
      end == WebFirstOf(text, {62}, i)
      tag == SubSeq(text, i + 1, end - 1)
      nameEnd == WebFirstOf(tag, {9, 10, 12, 32, 46}, 1)
      name == SubSeq(tag, 1, nameEnd - 1)
      classes == IF nameEnd > Len(tag) THEN [list |-> <<>>, at |-> nameEnd] ELSE IF tag[nameEnd] = 46 THEN VttClasses(tag, nameEnd + 1, <<>>) ELSE [list |-> <<>>, at |-> nameEnd]
      note == WebStripSpaces(HtmlNoted(WebFrom(tag, classes.at)))
      element == WebNewHtml(s, doc, IF name \in {N("c"), N("v"), N("lang")} THEN N("span") ELSE name)
      lang == IF name = N("lang") THEN Append(langs, note) ELSE langs
      s1 == IF name = N("v") THEN WebSetText(element.s, element.v, N("title"), note).s ELSE IF name = N("lang") THEN WebSetText(element.s, element.v, N("lang"), note).s ELSE element.s
      s2 == IF classes.list = <<>> THEN s1 ELSE WebSetText(s1, element.v, N("class"), WebJoined(classes.list)).s
      closed == Tail(tag)
      time == VttTime(tag, 1)
      stamp == WebNewNode(s, "ProcessingInstruction", doc, [piTarget |-> N("timestamp"), data |-> VttStamp(time.time)])
      Back(n) == SubSeq(open, 1, Len(open) - n)
      Next(state, stack, languages) == VttBuild(state, text, end + 1, stack, languages)
  IN IF i > Len(text) THEN s
     ELSE IF text[i] # 60 THEN IF data.data = <<>> THEN VttBuild(s, text, data.at, open, langs) ELSE VttBuild(WebInsert(node.s, node.v, top.el, Null), text, data.at, open, langs)
     ELSE IF tag = <<>> THEN Next(s, open, langs)
     ELSE IF tag[1] = 47 THEN CASE closed = top.name -> Next(s, Back(1), IF closed = N("lang") THEN SubSeq(langs, 1, Len(langs) - 1) ELSE langs)
                                [] closed = N("ruby") /\ top.name = N("rt") -> Next(s, Back(2), langs) [] OTHER -> Next(s, open, langs)
     ELSE IF tag[1] \in 48..57 THEN IF time = Absent THEN Next(s, open, langs) ELSE IF time.at <= Len(tag) THEN Next(s, open, langs) ELSE Next(WebInsert(stamp.s, stamp.v, top.el, Null), open, langs)
     ELSE IF name \notin VttTagNames \/ (name = N("rt") /\ top.name # N("ruby")) THEN Next(s, open, langs)
     ELSE Next(WebInsert(s2, element.v, top.el, Null), Append(open, [el |-> element.v, name |-> name]), lang)
\* An annotation with its character references replaced.
HtmlNoted(units) ==
  LET at == WebFirstOf(units, {38}, 1)
      reference == HtmlReference(units, at, FALSE)
  IN IF at > Len(units) THEN units ELSE SubSeq(units, 1, at - 1) \o reference.data \o HtmlNoted(WebFrom(units, reference.pos))
VttStamp(time) ==
  LET all == MathRound(NumMul(time, NumFromInt(1000)))
      Part(unit, count) == NumRemainder(MathFloor(NumDivide(all, NumFromInt(unit))), NumFromInt(count))
      Padded(number, least) == LET digits == NumToString(number) IN Repeat(48, IF Len(digits) < least THEN least - Len(digits) ELSE 0) \o digits
  IN Padded(MathFloor(NumDivide(all, NumFromInt(3600000))), 2) \o <<58>> \o Padded(Part(60000, 60), 2) \o <<58>> \o Padded(Part(1000, 60), 2) \o <<46>> \o Padded(Part(1, 1000), 3)

WebSlots_VTTCue == {"region", "vertical", "snapToLines", "line", "lineAlign", "position", "positionAlign", "size", "align", "text"}
VttIsShare(v) == IsNumber(v) => ~NumLess(v.value, PosZero) /\ ~NumLess(NumFromInt(100), v.value)
VTTCue_set(s, this, name, v) == IF name \in {"position", "size"} /\ ~VttIsShare(v) THEN WebThrow(s, "IndexSizeError") ELSE Ok(SetSlots(s, this, name :> v), Undefined)
VTTCue_new(s, this, a) ==
  IF ~CueCanEnd(a[2].value) THEN ThrowTypeError(s) ELSE Ok(SetSlots(s, this, [VttCue EXCEPT !.start = a[1].value, !.end = a[2].value, !.text = a[3]]), this)
WebSlots_DataCue == {"value", "type"}
DataCue_new(s, this, a) ==
  IF ~CueCanEnd(a[2].value) THEN ThrowTypeError(s) ELSE Ok(SetSlots(s, this, [value |-> a[3], type |-> IF a[4] = Absent THEN EmptyStr ELSE a[4]] @@ [VttCue EXCEPT !.start = a[1].value, !.end = a[2].value]), this)
VTTCue_getCueAsHTML(s, this, a) ==
  LET fragment == WebNewNode(s, "DocumentFragment", WebPage(s).document, <<>>)
  IN Ok(VttBuild(fragment.s, O(s, this).slots.text.value, 1, <<[el |-> fragment.v, name |-> <<>>]>>, <<>>), fragment.v)
WebSlots_VTTRegion == {"id", "width", "lines", "regionAnchorX", "regionAnchorY", "viewportAnchorX", "viewportAnchorY", "scroll"}
VTTRegion_set(s, this, name, v) == IF name # "lines" /\ ~VttIsShare(v) THEN WebThrow(s, "IndexSizeError") ELSE Ok(SetSlots(s, this, name :> v), Undefined)
VTTRegion_new(s, this, a) == Ok(SetSlots(s, this, VttRegion), this)
