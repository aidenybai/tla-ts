\* The values that SVG's animation elements give (SVG Animations §2.11 to §2.18 and SMIL Animation §3). The agent's smiling holds for each
\* animated element its shares, [one, name, p, turn, isTimed], by priority: the animation element, what it animates, how far it is in a
\* repetition, which one that is, and whether its simple duration is finite.
SmilPlace(me, now) ==
  LET spans == IF me.phase = "waiting" THEN SubSeq(me.spans, 1, Len(me.spans) - 1) ELSE me.spans
      isOn == me.phase = "active"
      last == spans[Len(spans)]
      spent == NumSub(IF isOn THEN now ELSE last.end, last.begin)
      isOver == ~isOn \/ ~NumLess(spent, me.plan.spread)
      used == MathMin2(spent, me.plan.spread)
      turns == MathFloor(NumDiv(used, me.plan.simple))
      rest == NumRem(used, me.plan.simple)
      isTimed == NumIsFinite(me.plan.simple)
      isWhole == isTimed /\ isOver /\ NumIsZero(rest) /\ NumLess(PosZero, used)
  IN IF spans = <<>> THEN Absent ELSE IF isOver /\ ~me.plan.isFrozen THEN Absent
     ELSE [p |-> IF ~isTimed THEN PosZero ELSE IF isWhole THEN OneNum ELSE NumDiv(rest, me.plan.simple), turn |-> IF ~isTimed THEN PosZero ELSE IF isWhole THEN NumSub(turns, OneNum) ELSE turns, isTimed |-> isTimed, begin |-> last.begin]
SmilMotion == N(" motion")
SmilNamed(s, one) ==
  LET name == WebAttrOrAbsent(s, one, N("attributeName")) IN
  IF O(s, one).slots.local = N("animateMotion") THEN SmilMotion ELSE IF name = Absent THEN <<>> ELSE LET units == WebStrip(name) IN IF units = N("xlink:href") THEN N("href") ELSE units
\* The shares by target, whose order is that of their begins and then of the tree (SMIL Animation §3.5).
SmilShared(s) ==
  LET Share(one) ==
        LET root == SmilRootOf(s, one)
            place == SmilPlace(O(s, one).slots.smil, SmilReel(s, root).now)
            target == SmilTarget(s, one)
            name == SmilNamed(s, one)
        IN IF ~SmilHasBegun(s, root) \/ place = Absent THEN <<>> ELSE IF target = Null \/ name = <<>> THEN <<>> ELSE <<[target |-> target, place |-> place, share |-> [one |-> one, name |-> name, p |-> place.p, turn |-> place.turn, isTimed |-> place.isTimed]]>>
      list == ConcatMap(WebState(s).smils, Share)
      IsBefore(a, b) == NumLess(a.place.begin, b.place.begin) \/ (a.place.begin = b.place.begin /\ LexLess(MotionTreePath(s, a.share.one), MotionTreePath(s, b.share.one)))
      Insert(acc, row) == LET k == Cardinality({i \in DOMAIN acc : ~IsBefore(row, acc[i])}) IN SubSeq(acc, 1, k) \o <<row>> \o SubSeq(acc, k + 1, Len(acc))
      sorted == WebFold(Insert, <<>>, list)
      Of(target) == LET rows == SelectSeq(sorted, LAMBDA row : row.target = target) IN [i \in DOMAIN rows |-> rows[i].share] \o <<>>
  IN [target \in {row.target : row \in Range(list)} |-> Of(target)]
\* Whether the conditions of an element and of what it's in (SVG 2 §5.9) let it run.
SmilIsAllowed(s, one) == \A up \in Range(LayoutUps(s, one)) : ~WebIs(s, up, "SVGElement") \/ SmilIsFit(s, up)
SmilIsFit(s, one) ==
  LET extensions == WebAttrOrAbsent(s, one, N("requiredExtensions"))
      asked == IF extensions = Absent THEN <<>> ELSE WebTokens(extensions)
      languages == WebAttrOrAbsent(s, one, N("systemLanguage"))
      words == SvgCommaWords(languages)
  IN (extensions = Absent \/ (asked # <<>> /\ Range(asked) \subseteq {HtmlNamespaces.html.value, HtmlNamespaces.math.value})) /\ (IF languages = Absent THEN TRUE ELSE \E i \in DOMAIN words : LET word == WebLower(words[i]) IN word = N("en") \/ FetchStarts(word, N("en-us")))
\* Shows what the animation elements give now, where a script changed what they're made of or their shares differ.
SmilPlayed(s, isChanged) ==
  LET was == WebState(s).smiling
      is == IF WebState(s).smils = <<>> THEN <<>> ELSE SmilShared(s)
      Fixed(t, element) == LET live == WebSlotOr(t, element, "live", <<>>) IN WebFold(LAMBDA acc, v : IF O(acc, v).slots.isFixed THEN SvgRefresh(acc, v) ELSE acc, t, live)
  IN IF was = is /\ ~isChanged THEN s ELSE IF DOMAIN was \cup DOMAIN is = {} THEN s ELSE WebFold(Fixed, WebUnstyled(SetWebState(s, [smiling |-> is, former |-> <<>>])), SetToSeqFrom(DOMAIN was \cup DOMAIN is, <<>>))
SmilSharesOf(s, element, name) == LET smiling == WebState(s).smiling IN IF element \in DOMAIN smiling THEN SelectSeq(smiling[element], LAMBDA share : share.name = name) ELSE <<>>

\* What an animation element's attributes say: [how, values, way, times, splines, points, isSum, isBuilt], where times and splines are
\* Absent if there are none and Empty if they're wrong.
SmilListed(text) ==
  LET parts == WebSplitOn(text, 59)
      list == [i \in DOMAIN parts |-> WebStrip(parts[i])] \o <<>>
  IN IF list[Len(list)] = <<>> THEN SubSeq(list, 1, Len(list) - 1) ELSE list
SmilFractions(text) ==
  LET list == SmilListed(text)
      Read(units) == LET numbers == SvgParseNumbers(units) IN IF numbers = Absent THEN Absent ELSE IF Len(numbers) # 1 THEN Absent ELSE IF NumLess(numbers[1], PosZero) \/ NumLess(OneNum, numbers[1]) THEN Absent ELSE StrToNum(units)
      numbers == [i \in DOMAIN list |-> Read(list[i])] \o <<>>
  IN IF text = Absent THEN Absent ELSE IF numbers = <<>> \/ \E i \in DOMAIN numbers : numbers[i] = Absent THEN Empty ELSE numbers
SmilSplines(text) ==
  LET list == SmilListed(text)
      curves == [i \in DOMAIN list |-> SvgParseNumbers(list[i])] \o <<>>
      IsCurve(curve) == IF curve = Absent THEN FALSE ELSE Len(curve) = 4 /\ \A k \in 1..4 : ~NumLess(curve[k], PosZero) /\ ~NumLess(OneNum, curve[k])
  IN IF text = Absent THEN Absent ELSE IF curves = <<>> \/ \E i \in DOMAIN curves : ~IsCurve(curves[i]) THEN Empty ELSE curves
SmilRead(s, one) ==
  LET Text(name) == WebAttrOrAbsent(s, one, name)
      local == O(s, one).slots.local
      from == Text(N("from"))
      to == Text(N("to"))
      by == Text(N("by"))
      values == Text(N("values"))
      way == Text(N("calcMode"))
      IsGiven(text) == text # Absent
      Made(how, list) ==
        [how |-> how, values |-> [i \in DOMAIN list |-> WebStrip(list[i])] \o <<>>, way |-> IF way \in {N("discrete"), N("linear"), N("paced"), N("spline")} THEN way ELSE IF local = N("animateMotion") THEN N("paced") ELSE N("linear"),
         times |-> SmilFractions(Text(N("keyTimes"))), splines |-> SmilSplines(Text(N("keySplines"))), points |-> SmilFractions(Text(N("keyPoints"))),
         isSum |-> Text(N("additive")) = N("sum"), isBuilt |-> Text(N("accumulate")) = N("sum")]
  IN CASE local = N("set") -> Made("set", IF IsGiven(to) THEN <<to>> ELSE <<>>)
       [] IsGiven(values) -> Made("values", SmilListed(values))
       [] IsGiven(to) -> IF IsGiven(from) THEN Made("from-to", <<from, to>>) ELSE Made("to", <<to>>)
       [] IsGiven(by) -> IF IsGiven(from) THEN Made("from-by", <<from, by>>) ELSE Made("by", <<by>>)
       [] OTHER -> Made("none", <<>>)
\* Which of a number of values an animation is at, as [i, q] where q is how far it is to the next one, or Absent for a wrong list of key
\* times or splines (§2.11). Gap gives the distance between a value and the next one.
SmilAt(read, share, count, way, Gap(_)) ==
  LET hasTimes == read.times # Absent /\ way # N("paced") /\ share.isTimed
      times == read.times
      isSorted == \A i \in 2..Len(times) : ~NumLess(times[i], times[i - 1])
      isWrong == IF ~hasTimes THEN FALSE ELSE IF times = Empty THEN TRUE ELSE Len(times) # count \/ ~NumIsZero(times[1]) \/ ~isSorted \/ (way # N("discrete") /\ times[Len(times)] # OneNum)
      isBent == way = N("spline") /\ share.isTimed
      isCrooked == IF ~isBent THEN FALSE ELSE read.splines \in {Absent, Empty} \/ (IF read.splines \in {Absent, Empty} THEN TRUE ELSE Len(read.splines) # count - 1)
      gaps == [i \in 1..(count - 1) |-> Gap(i)] \o <<>>
      whole == WebFold(NumAdd, PosZero, gaps)
      Share(i, n) == NumDiv(NumFromInt(i), NumFromInt(n))
      knots == IF hasTimes THEN times ELSE IF way = N("discrete") THEN [i \in 1..count |-> Share(i - 1, count)] ELSE IF way = N("paced") /\ ~NumIsZero(whole) THEN [i \in 1..count |-> NumDiv(WebFold(NumAdd, PosZero, SubSeq(gaps, 1, i - 1)), whole)] ELSE [i \in 1..count |-> Share(i - 1, count - 1)]
      last == IF way = N("discrete") THEN count ELSE count - 1
      passed == {i \in 1..last : ~NumLess(share.p, knots[i])}
      i == IF passed = {} THEN 1 ELSE CHOOSE i \in passed : \A j \in passed : j <= i
      size == NumSub(knots[i + 1], knots[i])
      q == IF NumIsZero(size) THEN OneNum ELSE MathMin2(OneNum, NumDiv(NumSub(share.p, knots[i]), size))
      curve == read.splines[i]
  IN IF isWrong \/ isCrooked THEN Absent ELSE IF count = 1 \/ way = N("discrete") THEN [i |-> IF count = 1 THEN 1 ELSE i, q |-> PosZero] ELSE [i |-> i, q |-> IF isBent THEN MotionBezier(curve[1], curve[2], curve[3], curve[4], q) ELSE q]
\* A value added to itself as often as a Number says.
SmilBits(times) == LET count == NumToInt(MathMin2(times, NumFromInt(1073741823))) IN [bit \in 1..30 |-> (count \div 2^(bit - 1)) % 2 = 1]
SmilSummed(start, value, times, Add(_, _)) ==
  LET bits == SmilBits(times)
      Step(acc, bit) == IF \A i \in bit..30 : ~bits[i] THEN acc ELSE [sum |-> IF bits[bit] THEN Add(acc.sum, acc.power) ELSE acc.sum, power |-> Add(acc.power, acc.power)]
  IN WebFold(Step, [sum |-> start, power |-> value], [bit \in 1..30 |-> bit]).sum
\* The value that a share gives over the one under it. Of reads a value, or gives Absent for a wrong one, and Fits says whether two mix.
SmilGiven(read, share, under, Of(_), Mix(_, _, _), Add(_, _), Fits(_, _), Gap(_, _)) ==
  LET given == [i \in DOMAIN read.values |-> Of(read.values[i])] \o <<>>
      isWell == given # <<>> /\ \A i \in DOMAIN given : given[i] # Absent
      last == given[Len(given)]
      isAdding == Fits(last, last)
      list == CASE read.how = "from-by" -> IF Fits(given[1], given[2]) THEN <<given[1], Add(given[1], given[2])>> ELSE <<>>
                [] read.how = "by" -> IF Fits(under, last) THEN <<under, Add(under, last)>> ELSE <<>>
                [] read.how = "to" -> <<under, last>>
                [] OTHER -> given
      isJumping == read.how = "set" \/ read.way = N("discrete") \/ \E i \in 2..Len(list) : ~Fits(list[i - 1], list[i])
      at == SmilAt(read, share, Len(list), IF isJumping THEN N("discrete") ELSE read.way, LAMBDA i : Gap(list[i], list[i + 1]))
      value == IF NumIsZero(at.q) THEN list[at.i] ELSE Mix(list[at.i], list[at.i + 1], at.q)
      isBuilt == read.isBuilt /\ read.how \notin {"to", "set"} /\ isAdding /\ NumLess(PosZero, share.turn)
      built == IF isBuilt THEN SmilSummed(value, IF read.how = "by" THEN last ELSE list[Len(list)], share.turn, Add) ELSE value
  IN IF ~isWell THEN under ELSE IF list = <<>> THEN under ELSE IF at = Absent THEN under ELSE IF read.isSum /\ read.how \notin {"to", "set", "by"} /\ isAdding THEN (IF Fits(under, built) THEN Add(under, built) ELSE built) ELSE built

\* Animated attributes, as text that replaces the attribute's: a list of numbers with units, or text that doesn't mix.
SmilLengths == {<<120>>, <<121>>, N("width"), N("height"), <<114>>, N("rx"), N("ry"), N("cx"), N("cy"), N("x1"), N("x2"), N("y1"), N("y2"), N("fx"), N("fy"), N("fr"), N("dx"), N("dy"), N("markerWidth"), N("markerHeight"), N("refX"), N("refY"), N("textLength"), N("startOffset")}
SmilNumbers ==
  {N("viewBox"), N("points"), N("stdDeviation"), N("kernelMatrix"), N("kernelUnitLength"), N("tableValues"), N("values"), N("rotate"), N("baseFrequency"), N("radius"), N("k1"), N("k2"), N("k3"), N("k4"), N("pathLength"), N("offset"), N("amplitude"),
   N("exponent"), N("intercept"), N("slope"), N("azimuth"), N("elevation"), N("bias"), N("divisor"), N("diffuseConstant"), N("specularConstant"), N("specularExponent"), N("limitingConeAngle"), N("pointsAtX"), N("pointsAtY"), N("pointsAtZ"),
   <<122>>, N("scale"), N("seed"), N("surfaceScale")}
SmilWholes == {N("order"), N("targetX"), N("targetY"), N("numOctaves")}
SmilPairs == {N("stdDeviation"), N("order"), N("radius"), N("baseFrequency"), N("kernelUnitLength")}
SmilTurners == {N("transform"), N("gradientTransform"), N("patternTransform")}
SmilValue(name, text) ==
  LET angle == SvgParseAngle(text)
      plain == SvgParseNumbers(text)
      sizes == SvgParseMany(text, SvgAllLengths)
      nums == CASE name \in SmilLengths -> sizes
                [] name = N("orient") -> IF angle = Absent THEN Absent ELSE <<angle>>
                [] name \in SmilNumbers \cup SmilWholes -> IF plain = Absent THEN Absent ELSE IF name = N("viewBox") /\ Len(plain) # 4 THEN Absent ELSE LET all == IF name \in SmilPairs /\ Len(plain) = 1 THEN plain \o plain ELSE plain IN [i \in DOMAIN all |-> [n |-> all[i], unit |-> <<>>]] \o <<>>
                [] OTHER -> Absent
  IN IF nums # Absent THEN [text |-> Absent, nums |-> nums] ELSE IF name \in SmilLengths \cup SmilNumbers \cup SmilWholes THEN Absent ELSE [text |-> text, nums |-> <<>>]
SmilText(name, value) ==
  LET Of(one) == SvgNumberText(IF name \in SmilWholes THEN MathRound(one.n) ELSE one.n) \o one.unit
  IN IF value.text # Absent THEN value.text ELSE SvgJoin([i \in DOMAIN value.nums |-> Of(value.nums[i])] \o <<>>, <<32>>)
SmilAxisName(name) ==
  CASE name \in {<<120>>, N("width"), N("cx"), N("rx"), N("x1"), N("x2"), N("fx"), N("dx"), N("refX"), N("markerWidth")} -> "x"
    [] name \in {<<121>>, N("height"), N("cy"), N("ry"), N("y1"), N("y2"), N("fy"), N("dy"), N("refY"), N("markerHeight")} -> "y" [] OTHER -> "r"
\* An attribute's animated text over its own, or Absent where nothing animates it. initial is what it stands for where it's missing.
SmilAttr(s, element, name, initial) ==
  LET axis == SmilAxisName(name)
      From(n, unit) == IF unit \in Range(SvgLengthUnits) THEN [n |-> SvgFromUser(s, element, axis, n, unit), unit |-> unit] ELSE [n |-> n, unit |-> <<>>]
  IN SmilAttrIn(s, element, name, initial, LAMBDA n, unit : SvgUserUnits(s, element, axis, n, unit), From)
\* The same where To gives a length in user units and From gives it back.
SmilAttrIn(s, element, name, initial, To(_, _), From(_, _)) ==
  LET shares == SmilSharesOf(s, element, name)
      own == WebAttrOrAbsent(s, element, name)
      ToUser(one) == IF name = N("orient") THEN SvgDegrees(one.n, one.unit) ELSE To(one.n, one.unit)
      FromUser(n, unit) == IF name = N("orient") THEN [n |-> SvgFromDegrees(n, unit), unit |-> IF unit = N("turn") THEN <<>> ELSE unit] ELSE From(n, unit)
      Pair(way, a, b, unit) == IF a.unit = b.unit THEN [n |-> TweenMix(way, a.n, b.n), unit |-> a.unit] ELSE FromUser(TweenMix(way, ToUser(a), ToUser(b)), unit)
      isPath == name = N("path")
      Both(way, a, b) == IF isPath THEN [a EXCEPT !.text = TweenSegments(way, @, b.text)] ELSE [text |-> Absent, nums |-> [i \in DOMAIN a.nums |-> Pair(way, a.nums[i], b.nums[i], IF way.k = "between" /\ NumLess(TweenHalf, way.p) THEN b.nums[i].unit ELSE a.nums[i].unit)] \o <<>>]
      \* A sum of lengths in more units than one is in user units.
      Read(text) ==
        LET stated == SmilValue(name, text)
            tokens == IF stated = Absent /\ name \in SmilLengths THEN CssTrim(SvgTokens(text)) ELSE <<>>
            tree == IF Len(tokens) # 1 THEN Absent ELSE IF tokens[1].t # "function" THEN Absent ELSE CssMathOf(tokens[1], "length")
            sum == IF tree = Absent THEN [k |-> "none"] ELSE CssSimplified(tree, <<>>)
            isSum == IF sum.k = "sum" THEN \A i \in DOMAIN sum.items : IF sum.items[i].k = "num" THEN sum.items[i].unit \in SvgAllLengths ELSE FALSE ELSE FALSE
        IN IF isSum THEN [text |-> Absent, nums |-> <<[n |-> WebFold(LAMBDA acc, item : NumAdd(acc, To(item.n, item.unit)), PosZero, sum.items), unit |-> <<>>]>>] ELSE stated
      Fits(a, b) == IF a = Absent \/ b = Absent THEN FALSE ELSE IF isPath THEN TweenSegments(TweenBetween(TweenHalf), a.text, b.text) # Absent ELSE a.nums # <<>> /\ Len(a.nums) = Len(b.nums)
      Gap(a, b) == IF isPath \/ ~Fits(a, b) THEN OneNum ELSE MathHypot([i \in DOMAIN a.nums |-> NumSub(ToUser(b.nums[i]), ToUser(a.nums[i]))] \o <<>>)
      Step(under, share) == IF O(s, share.one).slots.local = N("animateTransform") THEN under ELSE SmilGiven(SmilRead(s, share.one), share, under, Read, LAMBDA a, b, q : Both(TweenBetween(q), a, b), LAMBDA a, b : Both(TweenWay(N("add")), a, b), Fits, Gap)
      base == SmilValue(name, IF own = Absent THEN initial ELSE own)
      got == WebFold(Step, IF base = Absent THEN SmilValue(name, initial) ELSE base, shares)
  IN IF shares = <<>> THEN Absent ELSE IF name \in SmilTurners THEN SmilTurnText(s, shares, IF own = Absent THEN <<>> ELSE own) ELSE IF got = Absent THEN Absent ELSE SmilText(name, got)
\* An attribute as it's shown, for what draws it.
SmilSeen(s, element, name) == IF element \notin DOMAIN WebState(s).smiling THEN WebAttrOrAbsent(s, element, name) ELSE LET shown == SmilAttr(s, element, name, <<48>>) IN IF shown = Absent THEN WebAttrOrAbsent(s, element, name) ELSE shown
SmilSeenOr(s, element, name, default) == LET text == SmilSeen(s, element, name) IN IF text = Absent THEN default ELSE text

\* Animated transforms (§2.17): the list that animateTransform elements leave of a list of functions.
SmilTurnKinds == (N("translate") :> 2) @@ (N("scale") :> 2) @@ (N("rotate") :> 3) @@ (N("skewX") :> 1) @@ (N("skewY") :> 1)
SmilTurnValue(kind, text) ==
  LET numbers == SvgParseNumbers(text)
      counts == SvgFunctionCounts[SvgUnitNumber(SvgFunctionNames, kind)]
  IN IF numbers = Absent THEN Absent ELSE IF Len(numbers) \notin counts THEN Absent ELSE [i \in 1..SmilTurnKinds[kind] |-> IF i <= Len(numbers) THEN numbers[i] ELSE IF kind = N("scale") THEN numbers[1] ELSE PosZero]
SmilTurnOne(s, share, under) ==
  LET given == WebAttrOrAbsent(s, share.one, N("type"))
      kind == IF given = Absent THEN N("translate") ELSE given
      read == SmilRead(s, share.one)
      zero == [i \in 1..SmilTurnKinds[kind] |-> IF read.how = "to" /\ kind = N("scale") THEN OneNum ELSE PosZero]
      Each(way, a, b) == [i \in DOMAIN a |-> TweenMix(way, a[i], b[i])]
      Fits(a, b) == a # Absent /\ b # Absent
      Gap(a, b) == IF kind = N("rotate") THEN NumAbs(NumSub(b[1], a[1])) ELSE MathHypot([i \in DOMAIN a |-> NumSub(b[i], a[i])])
      value == SmilGiven([read EXCEPT !.isSum = FALSE], share, zero, LAMBDA text : SmilTurnValue(kind, text), LAMBDA a, b, q : Each(TweenBetween(q), a, b), LAMBDA a, b : Each(TweenWay(N("add")), a, b), Fits, Gap)
      isWell == read.values # <<>> /\ \A i \in DOMAIN read.values : SmilTurnValue(kind, read.values[i]) # Absent
      own == kind \o <<40>> \o SvgJoin([i \in DOMAIN value |-> SvgNumberText(value[i])] \o <<>>, <<32>>) \o <<41>>
  IN IF kind \notin DOMAIN SmilTurnKinds \/ O(s, share.one).slots.local # N("animateTransform") THEN under ELSE IF ~isWell THEN under ELSE IF read.isSum \/ read.how = "by" THEN IF under \in {<<>>, N("none")} THEN own ELSE under \o <<32>> \o own ELSE own
SmilTurnText(s, shares, own) == WebFold(LAMBDA under, share : SmilTurnOne(s, share, under), own, shares)

\* Animated properties. An animation sets one above the author's normal declarations and below the important ones (§2.7 and SMIL Animation §3.5).
SmilNamesOf(local, attribute) == LET own == SvgHintProperty(local, attribute) IN IF own = <<>> THEN {} ELSE {own} \cup Range(WebStyles[own].longhands)
SmilNamesOn(s, target) ==
  LET smiling == WebState(s).smiling
      local == ShapeLocal(s, target.node)
  IN IF smiling = <<>> \/ target.pseudo # <<>> THEN {} ELSE IF target.node \notin DOMAIN smiling THEN {} ELSE UNION {SmilNamesOf(local, share.name) : share \in Range(smiling[target.node])}
SmilComputed(s, cx, target, name, steady, candidates) ==
  LET local == ShapeLocal(s, target.node)
      IsOf(share) == name \in SmilNamesOf(local, share.name)
      shares == IF target.pseudo # <<>> \/ target.node \notin DOMAIN WebState(s).smiling THEN <<>> ELSE SelectSeq(WebState(s).smiling[target.node], IsOf)
      isFirm == IF candidates = <<>> THEN FALSE ELSE Head(candidates).key[1] >= 4
      Of(text) == TweenOf(s, cx, target, name, Absent, CssValued(s, cx, target, name, [name |-> name, value |-> text, base |-> Absent]))
      Read(share, text) ==
        LET found == SelectSeq(IF WebLower(text) \in WebStyleWide THEN <<[name |-> name, value |-> WebLower(text)]>> ELSE SvgHintValue(SvgHintProperty(local, share.name), text), LAMBDA one : one.name = name)
        IN IF found = <<>> THEN Absent ELSE Of(found[Len(found)].value)
      Fits(a, b) == IF a = Absent \/ b = Absent \/ name \in {N("visibility"), N("display"), N("content-visibility"), N("overlay")} THEN FALSE ELSE TweenMerged(name, Absent, TweenBetween(TweenHalf), a.parts, b.parts) # Absent
      Reach(parts) == ConcatMap(parts, LAMBDA part : IF part.t = "number" THEN <<part.n>> ELSE IF part.t = "color" THEN [i \in 1..3 |-> IF part.color.c[i] = Absent THEN PosZero ELSE part.color.c[i]] ELSE <<>>)
      Gap(a, b) == LET one == Reach(a.parts) two == Reach(b.parts) IN IF Len(one) # Len(two) THEN OneNum ELSE MathHypot([i \in DOMAIN one |-> NumSub(two[i], one[i])] \o <<>>)
      \* Nothing can be added to an empty path.
      IsVain(read) == name = <<100>> /\ (read.isSum \/ read.how \in {"from-by", "by"}) /\ (IF read.values = <<>> THEN TRUE ELSE read.values[Len(read.values)] = <<>>)
      Step(under, share) ==
        IF O(s, share.one).slots.local = N("animateTransform") \/ IsVain(SmilRead(s, share.one)) THEN under
        ELSE SmilGiven(SmilRead(s, share.one), share, under, LAMBDA text : Read(share, text), LAMBDA a, b, q : TweenGo(name, Absent, TweenBetween(q), a, b), LAMBDA a, b : TweenGo(name, Absent, TweenWay(N("add")), a, b), Fits, Gap)
      Turn(under, share) ==
        LET own == SmilTurnOne(s, share, <<>>)
            read == SmilRead(s, share.one)
            css == IF own = <<>> THEN Absent ELSE SvgHintTransform(own)
        IN IF css = Absent THEN under ELSE CssValued(s, cx, target, name, [name |-> name, value |-> IF (read.isSum \/ read.how = "by") /\ under # N("none") THEN under \o <<32>> \o css ELSE css, base |-> Absent])
  IN IF shares = <<>> \/ isFirm THEN steady ELSE IF name = N("transform") THEN WebFold(Turn, steady, shares) ELSE TweenShown(s, cx, target, name, Absent, WebFold(Step, Of(steady), shares))

\* Motion (§2.16), as the matrix that goes before an element's own transform, or Absent. g is a layout and view the element's viewport.
SmilMoved(g, node, view) ==
  LET shares == SmilSharesOf(g.s, node, SmilMotion)
      Step(under, share) == LET own == SmilMotionOf(g, node, view, share) IN IF own = Absent THEN under ELSE IF own.isSum /\ under # Absent THEN MatrixTimes(under, own.m) ELSE own.m
  IN IF shares = <<>> THEN Absent ELSE WebFold(Step, Absent, shares)
SmilMotionOf(g, node, view, share) ==
  LET one == share.one
      read == SmilRead(g.s, one)
      kids == SelectSeq(WebChildren(g.s, one), LAMBDA kid : SvgIs(g.s, kid, {N("mpath")}))
      shape == IF kids = <<>> THEN Null ELSE LET href == OuterText(g.s, kids[1]) IN IF href = Absent THEN Null ELSE ShapeReferent(g.s, kids[1], href)
      data == WebAttrOrAbsent(g.s, one, N("path"))
      Point(text) == LET list == SvgParseMany(text, SvgAllLengths) IN IF list = Absent THEN Absent ELSE IF Len(list) # 2 THEN Absent ELSE <<ShapeMeasured(g, node, list[1].n, list[1].unit, view[1]), ShapeMeasured(g, node, list[2].n, list[2].unit, view[2])>>
      given == [i \in DOMAIN read.values |-> Point(read.values[i])] \o <<>>
      isWell == given # <<>> /\ \A i \in DOMAIN given : given[i] # Absent
      points == CASE read.how = "from-by" -> <<given[1], PathAdd(given[1], given[2])>> [] read.how \in {"by", "to"} -> <<PathOrigin, given[1]>> [] OTHER -> given
      drawn == [i \in DOMAIN points |-> [kind |-> IF i = 1 THEN "move" ELSE "line", from |-> IF i = 1 THEN PathOrigin ELSE points[i - 1], points |-> <<points[i]>>]] \o <<>>
      pieces == IF kids # <<>> THEN IF shape = Null THEN <<>> ELSE IF ShapeLocal(g.s, shape) \in ShapeGeometry THEN ShapePieces(g, shape, view) ELSE <<>> ELSE IF data # Absent THEN PathPieces(PathParse(data)) ELSE IF isWell THEN drawn ELSE <<>>
      lengths == [i \in DOMAIN pieces |-> IF pieces[i].kind = "move" THEN PosZero ELSE PathPieceLength(pieces[i])] \o <<>>
      whole == WebFold(NumAdd, PosZero, lengths)
      \* The points that key times go with are the ends of the segments, without the moves after the first.
      stops == SelectSeq([i \in DOMAIN pieces |-> i] \o <<>>, LAMBDA i : i = 1 \/ pieces[i].kind # "move")
      Until(i) == WebFold(NumAdd, PosZero, SubSeq(lengths, 1, i))
      keyed == read.points # Absent
      at == IF read.points = Empty THEN Absent ELSE SmilAt(read, share, IF keyed THEN Len(read.points) ELSE Len(stops), IF keyed /\ read.way = N("paced") THEN N("linear") ELSE read.way, LAMBDA i : NumSub(Until(stops[i + 1]), Until(stops[i])))
      Far(i) == IF keyed THEN NumMul(read.points[i], whole) ELSE Until(stops[i])
      isMatched == IF ~keyed THEN TRUE ELSE IF read.points = Empty THEN FALSE ELSE read.times \notin {Absent, Empty} /\ (IF read.times \in {Absent, Empty} THEN FALSE ELSE Len(read.times) = Len(read.points))
      distance == IF NumIsZero(at.q) THEN Far(at.i) ELSE TweenMix(TweenBetween(at.q), Far(at.i), Far(at.i + 1))
      piece == IF ~keyed /\ NumIsZero(at.q) THEN stops[at.i] ELSE 0
      ends == pieces[Len(pieces)].points
      found == SmilPlaceOn(pieces, lengths, distance, piece)
      last == ends[Len(ends)]
      isBuilt == read.isBuilt /\ NumLess(PosZero, share.turn) /\ read.how # "to"
      place == IF isBuilt THEN PathAdd(found.point, PathTimes(last, share.turn)) ELSE found.point
      turn == WebAttrOrAbsent(g.s, one, N("rotate"))
      angle == IF turn = Absent THEN Absent ELSE SvgParseNumbers(turn)
      heading == NumDiv(NumMul(MathAtan2(found.way[2], found.way[1]), NumFromInt(180)), FdlibmPi)
      degrees == CASE turn = N("auto") -> heading [] turn = N("auto-reverse") -> NumAdd(heading, NumFromInt(180)) [] angle = Absent -> PosZero [] OTHER -> IF Len(angle) = 1 THEN angle[1] ELSE PosZero
      move == MatrixMove(place[1], place[2], PosZero)
  IN IF pieces = <<>> \/ ~isMatched THEN Absent ELSE IF at = Absent THEN Absent ELSE [m |-> IF NumIsZero(degrees) THEN move ELSE MatrixTimes(move, MatrixTurn(degrees)), isSum |-> read.isSum \/ (kids = <<>> /\ data = Absent /\ read.how = "by")]
\* The point at a distance along a path, or at the end of one of its pieces where that is known, and the direction there.
SmilPlaceOn(pieces, lengths, distance, piece) ==
  LET drawn == {i \in DOMAIN pieces : NumLess(PosZero, lengths[i])}
      Before(i) == WebFold(NumAdd, PosZero, SubSeq(lengths, 1, i - 1))
      reached == {i \in drawn : ~NumLess(distance, Before(i))}
      i == IF reached = {} THEN CHOOSE i \in drawn : \A j \in drawn : i <= j ELSE CHOOSE i \in reached : \A j \in reached : j <= i
      found == RouteAlong(pieces, i, i, MathMin2(lengths[i], MathMax2(PosZero, NumSub(distance, Before(i)))))
      end == LET points == pieces[piece].points IN points[Len(points)]
  IN IF drawn = {} THEN [point |-> LET points == pieces[Len(pieces)].points IN points[Len(points)], way |-> <<OneNum, PosZero>>] ELSE IF piece = 0 THEN found ELSE [found EXCEPT !.point = end]
