\* Combining two values of a property (CSS Values 4 §3). A way is [k, p]: "between" with how far p is from the first
\* to the second, "add" or "accumulate". A combination is Absent where the values don't go together.
TweenBetween(p) == [k |-> "between", p |-> p]
TweenWay(word) == [k |-> IF word = N("accumulate") THEN "accumulate" ELSE "add", p |-> PosZero]
TweenHalf == NumDiv(OneNum, NumFromInt(2))
TweenMix(way, a, b) == IF way.k = "between" THEN NumAdd(NumMul(a, NumSub(OneNum, way.p)), NumMul(b, way.p)) ELSE NumAdd(a, b)
\* The same for a number that is one where it changes nothing.
TweenMixOne(way, a, b) == IF way.k = "accumulate" THEN NumSub(NumAdd(a, b), OneNum) ELSE TweenMix(way, a, b)
\* What a value gives way to at a point between the two.
TweenJump(way, a, b) == IF way.k = "between" THEN IF NumLess(way.p, TweenHalf) THEN a ELSE b ELSE b
TweenTree(part) == IF part.t = "math" THEN part.tree ELSE CssNum(part.n, part.unit)
TweenIsSize(part) == part.t \in {"number", "math"}
TweenKindOf(part) ==
  IF part.t = "math" THEN IF part.base = "percentage" THEN "length" ELSE part.base ELSE IF part.unit = <<>> THEN "number" ELSE IF part.unit = <<37>> THEN "percentage" ELSE IF CssIsLength(part.unit) THEN "length" ELSE "other"
TweenSize(way, a, b) ==
  LET kinds == {TweenKindOf(a), TweenKindOf(b)}
      Share(n, part) == [k |-> "product", items |-> <<CssNum(n, <<>>), TweenTree(part)>>]
      items == IF way.k = "between" THEN <<Share(NumSub(OneNum, way.p), a), Share(way.p, b)>> ELSE <<TweenTree(a), TweenTree(b)>>
      tree == CssSimplified([k |-> "sum", items |-> items], CssAbsolute)
      isSame == IF a.t = "number" /\ b.t = "number" THEN a.unit = b.unit ELSE FALSE
  IN IF isSame THEN CssNumberOf(TweenMix(way, a.n, b.n), a.unit) ELSE IF "number" \in kinds /\ kinds # {"number"} THEN Absent
     ELSE IF tree.k = "num" THEN CssNumberOf(tree.n, tree.unit) ELSE [t |-> "math", tree |-> tree, base |-> IF a.t = "math" THEN a.base ELSE IF b.t = "math" THEN b.base ELSE "length", isWhole |-> FALSE, least |-> Absent, most |-> Absent]

\* Colors: legacy ones mix in sRGB and others in Oklab, with their channels multiplied by their alphas (CSS Color 4 §12).
TweenIsColor(part) == part.t \in {"color", "tint"}
TweenClear == CssColorOf(N("rgb"), <<PosZero, PosZero, PosZero>>, PosZero)
TweenColors(way, one, two) ==
  LET isPlain == one.space = N("rgb") /\ two.space = N("rgb")
      a == IF isPlain THEN one ELSE CssConverted(one, N("oklab"))
      b == IF isPlain THEN two ELSE CssConverted(two, N("oklab"))
      Or(x, y) == IF x # Absent THEN x ELSE IF y # Absent THEN y ELSE PosZero
      alpha == CssClamp(TweenMix(way, Or(a.alpha, b.alpha), Or(b.alpha, a.alpha)), 0, 1)
      Channel(i) ==
        LET sum == TweenMix(way, NumMul(Or(a.c[i], b.c[i]), Or(a.alpha, b.alpha)), NumMul(Or(b.c[i], a.c[i]), Or(b.alpha, a.alpha))) IN
        IF NumIsZero(alpha) THEN PosZero ELSE NumDiv(sum, alpha)
  IN CssColorOf(a.space, <<Channel(1), Channel(2), Channel(3)>>, alpha)
TweenColor(way, a, b) ==
  LET one == CssTintColor(a, CssAbsolute)
      two == CssTintColor(b, CssAbsolute)
  IN IF one = Absent \/ two = Absent THEN Absent ELSE CssColorPart(TweenColors(way, one, two))
\* Parts with the element's own color where they name it.
TweenInked(parts, units) ==
  [i \in DOMAIN parts |-> IF parts[i].t = "tint" \/ parts[i] = CssWord(N("currentcolor")) THEN CssTintComputed(parts[i], units) ELSE IF parts[i].t \in {"function", "block"} THEN [parts[i] EXCEPT !.args = TweenInked(@, units)] ELSE parts[i]] \o <<>>

\* Values of the same shape.
TweenPictures == CssLinearGradients \cup CssRadialGradients \cup CssConicGradients \cup {N("image-set"), N("-webkit-image-set"), N("cross-fade"), N("-webkit-cross-fade"), N("image"), N("element"), N("paint"), N("symbols")}
TweenPart(way, a, b) ==
  LET args == TweenParts(way, a.args, b.args)
      \* Radii that are keywords don't combine (CSS Shapes 1 §3.4).
      IsHeld(part) == WebLower(part.v) \in {N("circle"), N("ellipse")} /\ \E i \in DOMAIN part.args : part.args[i].t = "word" /\ (IF part.args[i].t = "word" THEN part.args[i].v \in {N("closest-side"), N("farthest-side"), N("closest-corner"), N("farthest-corner")} ELSE FALSE)
  IN
  CASE TweenIsSize(a) /\ TweenIsSize(b) -> TweenSize(way, a, b)
    [] TweenIsColor(a) /\ TweenIsColor(b) -> TweenColor(way, a, b)
    [] a.t = "function" /\ b.t = "function" ->
         IF {WebLower(a.v), WebLower(b.v)} \in {{N("shape")}, {N("shape"), N("path")}} THEN TweenShape(way, a, b)
         ELSE IF WebLower(a.v) # WebLower(b.v) \/ WebLower(a.v) \in TweenPictures \/ IsHeld(a) \/ IsHeld(b) THEN IF a = b THEN a ELSE Absent
         ELSE IF WebLower(a.v) = N("path") THEN TweenPath(way, a, b) ELSE IF args = Absent THEN Absent ELSE [a EXCEPT !.args = args]
    [] a.t = "block" /\ b.t = "block" -> IF a.v # b.v \/ args = Absent THEN Absent ELSE [a EXCEPT !.args = args]
    [] a.t = b.t -> IF a = b THEN a ELSE Absent
    [] OTHER -> Absent
TweenParts(way, a, b) ==
  LET list == [i \in DOMAIN a |-> TweenPart(way, a[i], b[i])] \o <<>> IN
  IF Len(a) # Len(b) THEN Absent ELSE IF \E i \in DOMAIN list : list[i] = Absent THEN Absent ELSE list
\* Path data with the same commands (SVG 2 §9.3.2).
TweenSegments(way, a, b) ==
  LET one == PathAbsolute(PathParse(a))
      two == PathAbsolute(PathParse(b))
      Value(type, k, x, y) == IF type = 65 /\ k \in {4, 5} THEN TweenHold(way, x, y, OneNum) ELSE TweenMix(way, x, y)
      isSame == Len(one) = Len(two) /\ (IF Len(one) = Len(two) THEN \A i \in DOMAIN one : one[i].type = two[i].type ELSE FALSE)
  IN IF ~isSame THEN Absent ELSE PathText([i \in DOMAIN one |-> [one[i] EXCEPT !.values = [k \in DOMAIN @ |-> Value(one[i].type, k, @[k], two[i].values[k])]]] \o <<>>)
TweenPath(way, a, b) ==
  LET n == Len(a.args)
      text == TweenSegments(way, a.args[n].v, b.args[n].v)
  IN IF n # Len(b.args) THEN Absent ELSE IF SubSeq(a.args, 1, n - 1) # SubSeq(b.args, 1, n - 1) \/ text = Absent THEN Absent ELSE [a EXCEPT !.args[n].v = text]
\* One of two words, or what wins where they differ between them.
TweenHold(way, a, b, winner) ==
  IF a = b THEN a ELSE IF way.k # "between" THEN winner ELSE IF ~NumLess(PosZero, way.p) THEN a ELSE IF ~NumLess(way.p, OneNum) THEN b ELSE winner
\* The fill rule and the commands of a shape() or a path() (CSS Shapes 1 §3.1.1).
TweenCommands(part) ==
  LET isPath == WebLower(part.v) = N("path")
      layers == CssPartLayers(part.args)
      isRuled == ~isPath /\ CssIsWordOf(part.args[1], {N("nonzero"), N("evenodd")})
      segments == PathParse(part.args[Len(part.args)].v)
      Command(i) ==
        LET upper == PathUpper(segments[i].type)
            values == [k \in DOMAIN segments[i].values |-> CssNumberOf(segments[i].values[k], N("px"))] \o <<>>
            n == Len(values)
            lead == <<CssWord(IF segments[i].type = upper THEN N("to") ELSE N("by"))>>
            end == lead \o SubSeq(values, n - 1, n)
            with == CssWord(N("with"))
            Flag(k, word) == IF NumIsZero(values[k].n) THEN <<>> ELSE <<CssWord(word)>>
        IN CASE i = 1 -> <<CssWord(N("from"))>> \o values
             [] upper = 90 -> <<CssWord(N("close"))>>
             [] upper = 72 -> <<CssWord(N("hline"))>> \o lead \o values
             [] upper = 86 -> <<CssWord(N("vline"))>> \o lead \o values
             [] upper = 67 -> <<CssWord(N("curve"))>> \o end \o <<with, values[1], values[2], CssChar(47), values[3], values[4]>>
             [] upper = 81 -> <<CssWord(N("curve"))>> \o end \o <<with, values[1], values[2]>>
             [] upper = 83 -> <<CssWord(N("smooth"))>> \o end \o <<with, values[1], values[2]>>
             [] upper = 84 -> <<CssWord(N("smooth"))>> \o end
             [] upper = 65 -> <<CssWord(N("arc"))>> \o end \o <<CssWord(N("of")), values[1], values[2]>> \o Flag(5, N("cw")) \o Flag(4, N("large")) \o <<CssWord(N("rotate")), CssNumberOf(values[3].n, N("deg"))>>
             [] OTHER -> <<CssWord(IF upper = 77 THEN N("move") ELSE N("line"))>> \o end
  IN IF isPath THEN [rule |-> IF part.args[1] = CssWord(N("evenodd")) THEN <<part.args[1]>> ELSE <<>>, list |-> [i \in DOMAIN segments |-> Command(i)] \o <<>>]
     ELSE [rule |-> IF part.args[1] = CssWord(N("evenodd")) THEN <<part.args[1]>> ELSE <<>>, list |-> IF isRuled THEN <<Tail(layers[1])>> \o Tail(layers) ELSE layers]
TweenArc(layer) ==
  LET At(word) == {i \in DOMAIN layer : layer[i] = CssWord(word)}
      of == At(N("of"))
      first == 1 + (CHOOSE i \in of : TRUE)
      hasTwo == IF first < Len(layer) THEN TweenIsSize(layer[first + 1]) ELSE FALSE
      turn == At(N("rotate"))
  IN [end |-> SubSeq(layer, 1, 4), radii |-> IF of = {} THEN <<>> ELSE SubSeq(layer, first, IF hasTwo THEN first + 1 ELSE first), sweep |-> IF At(N("cw")) = {} THEN N("ccw") ELSE N("cw"),
      size |-> IF At(N("large")) = {} THEN N("small") ELSE N("large"), turn |-> IF turn = {} THEN CssNumberOf(PosZero, N("deg")) ELSE layer[1 + (CHOOSE i \in turn : TRUE)]]
TweenArcs(way, a, b) ==
  LET one == TweenArc(a)
      two == TweenArc(b)
      \* A single length is both radii, and a single percentage is of another size than two are.
      Radii(list, other) == IF Len(list) = 1 /\ Len(other) = 2 /\ (IF list = <<>> THEN FALSE ELSE list[1].t = "number" /\ TweenKindOf(list[1]) = "length") THEN list \o list ELSE list
      end == TweenParts(way, one.end, two.end)
      radii == TweenParts(way, Radii(one.radii, two.radii), Radii(two.radii, one.radii))
      turn == TweenPart(way, one.turn, two.turn)
  IN IF end = Absent \/ radii = Absent \/ turn = Absent THEN Absent
     ELSE end \o (IF radii = <<>> THEN <<>> ELSE <<CssWord(N("of"))>> \o radii) \o <<CssWord(TweenHold(way, one.sweep, two.sweep, N("cw"))), CssWord(TweenHold(way, one.size, two.size, N("large"))), CssWord(N("rotate")), turn>>
TweenShape(way, a, b) ==
  LET one == TweenCommands(a)
      two == TweenCommands(b)
      arc == CssWord(N("arc"))
      list == [i \in DOMAIN one.list |-> IF one.list[i][1] = arc /\ two.list[i][1] = arc THEN TweenArcs(way, one.list[i], two.list[i]) ELSE TweenParts(way, one.list[i], two.list[i])] \o <<>>
  IN IF one.rule # two.rule \/ Len(one.list) # Len(two.list) THEN Absent ELSE IF \E i \in DOMAIN list : list[i] = Absent THEN Absent
     ELSE [a EXCEPT !.v = N("shape"), !.args = one.rule \o SvgJoin(list, <<CssChar(44)>>)]
\* A polygon with the rounding that it leaves out.
TweenPolygon(args) ==
  LET round == <<CssWord(N("round")), CssNumberOf(PosZero, N("px"))>> IN
  IF CssWord(N("round")) \in Range(args) THEN args ELSE IF CssIsWordOf(args[1], {N("nonzero"), N("evenodd")}) THEN <<args[1]>> \o round \o Tail(args) ELSE round \o <<CssChar(44)>> \o args
\* Lists that repeat up to their least common multiple, and lists whose shorter one gets neutral items.
TweenShared(a, b) == LET most == LayoutMax(a, b) IN CHOOSE n \in most..(a * b) : n % a = 0 /\ n % b = 0 /\ \A k \in most..(n - 1) : k % a # 0 \/ k % b # 0
TweenRepeated(way, one, two) ==
  [i \in 1..(IF one = <<>> \/ two = <<>> THEN 0 ELSE TweenShared(Len(one), Len(two))) |-> TweenParts(way, one[((i - 1) % Len(one)) + 1], two[((i - 1) % Len(two)) + 1])] \o <<>>
TweenLayers(way, a, b) ==
  LET list == TweenRepeated(way, CssPartLayers(a), CssPartLayers(b))
  IN IF \E i \in DOMAIN list : list[i] = Absent THEN Absent ELSE SvgJoin(list, <<CssChar(44)>>)
\* The lists of gap decorations, whose repeat(auto) meets one with as many values before and after it (CSS Gap Decorations 1 §4.7).
TweenRules == {N("column-rule-width"), N("row-rule-width"), N("column-rule-color"), N("row-rule-color")}
TweenRuleList(parts) ==
  LET IsRepeat(layer) == IF layer[1].t = "function" THEN WebLower(layer[1].v) = N("repeat") ELSE FALSE
      Step(acc, layer) ==
        LET inner == IF IsRepeat(layer) THEN CssPartLayers(layer[1].args) ELSE <<layer>>
            values == IF ~IsRepeat(layer) THEN inner ELSE IF inner[1][1].t = "word" THEN <<>> ELSE ConcatMap(GridUpTo(NumToInt(inner[1][1].n)), LAMBDA i : Tail(inner))
        IN IF IsRepeat(layer) /\ values = <<>> THEN [acc EXCEPT !.auto = Tail(inner), !.like = layer[1]] ELSE IF acc.like = Absent THEN [acc EXCEPT !.lead = @ \o values] ELSE [acc EXCEPT !.trail = @ \o values]
  IN WebFold(Step, [lead |-> <<>>, auto |-> <<>>, trail |-> <<>>, like |-> Absent], CssPartLayers(parts))
TweenRuled(way, a, b) ==
  LET one == TweenRuleList(a)
      two == TweenRuleList(b)
      isAuto == one.like # Absent
      isLike == isAuto = (two.like # Absent) /\ (~isAuto \/ (Len(one.lead) = Len(two.lead) /\ Len(one.trail) = Len(two.trail)))
      lead == TweenRepeated(way, one.lead, two.lead)
      auto == TweenRepeated(way, one.auto, two.auto)
      trail == TweenRepeated(way, one.trail, two.trail)
      Comma(list) == SvgJoin(list, <<CssChar(44)>>)
      middle == IF isAuto THEN <<<<[one.like EXCEPT !.args = Comma(<<CssPartLayers(@)[1]>> \o auto)]>>>> ELSE <<>>
  IN IF ~isLike THEN Absent ELSE IF Absent \in Range(lead \o auto \o trail) THEN Absent ELSE Comma(lead \o middle \o trail)
TweenPadded(way, a, b, Pair(_, _, _), Neutral(_)) ==
  LET count == LayoutMax(Len(a), Len(b))
      list == [i \in 1..count |-> Pair(way, IF i > Len(a) THEN Neutral(b[i]) ELSE a[i], IF i > Len(b) THEN Neutral(a[i]) ELSE b[i])] \o <<>>
  IN IF \E i \in DOMAIN list : list[i] = Absent THEN Absent ELSE list
TweenNone == <<CssWord(N("none"))>>
TweenItems(parts) ==
  LET IsMade(part) == IF part.t = "raw" THEN ~TweenIsMixed(<<part>>) ELSE FALSE IN
  IF parts = TweenNone THEN <<>> ELSE ConcatMap(parts, LAMBDA part : IF IsMade(part) THEN CssPartsOfText(N("transform"), part.v) ELSE <<part>>)

\* Shadows as [inset, color, sizes] (CSS Backgrounds 3 §6.1).
TweenShadowOf(layer) ==
  LET sizes == SelectSeq(layer, TweenIsSize)
      inks == SelectSeq(layer, LAMBDA part : ~TweenIsSize(part) /\ part # CssWord(N("inset")))
  IN [isInset |-> \E i \in DOMAIN layer : layer[i] = CssWord(N("inset")), ink |-> IF inks = <<>> THEN CssWord(N("currentcolor")) ELSE inks[1], sizes |-> sizes \o [i \in 1..(3 - Len(sizes)) |-> CssNumberOf(PosZero, N("px"))]]
TweenShadow(way, a, b) ==
  LET sizes == TweenParts(way, a.sizes, b.sizes)
      ink == TweenPart(way, a.ink, b.ink)
  IN IF a.isInset # b.isInset \/ sizes = Absent \/ ink = Absent THEN Absent ELSE [a EXCEPT !.ink = ink, !.sizes = sizes]
TweenNoShadow(like) == [like EXCEPT !.ink = CssColorPart(TweenClear), !.sizes = [i \in DOMAIN @ |-> CssNumberOf(PosZero, N("px"))]]
TweenShadows(way, a, b) ==
  LET Read(parts) == IF parts = TweenNone THEN <<>> ELSE [i \in DOMAIN CssPartLayers(parts) |-> TweenShadowOf(CssPartLayers(parts)[i])]
      Write(shadow) == <<shadow.ink>> \o shadow.sizes \o (IF shadow.isInset THEN <<CssWord(N("inset"))>> ELSE <<>>)
      list == IF way.k = "add" THEN Read(a) \o Read(b) ELSE TweenPadded(way, Read(a), Read(b), TweenShadow, TweenNoShadow)
  IN IF list = Absent THEN Absent ELSE IF list = <<>> THEN TweenNone ELSE SvgJoin([i \in DOMAIN list |-> Write(list[i])], <<CssChar(44)>>)

\* Filters (Filter Effects §13).
TweenOnes == {N("brightness"), N("contrast"), N("opacity"), N("saturate")}
TweenFilterArgs(part) ==
  LET name == WebLower(part.v) IN
  IF part.args # <<>> THEN part.args ELSE IF name = N("blur") THEN <<CssNumberOf(PosZero, N("px"))>> ELSE IF name = N("hue-rotate") THEN <<CssNumberOf(PosZero, N("deg"))>> ELSE <<CssNumberOf(OneNum, <<>>)>>
TweenNoFilter(like) ==
  LET name == WebLower(like.v) IN
  IF like.t # "function" THEN like ELSE IF name = N("drop-shadow") THEN [like EXCEPT !.args = LET shadow == TweenNoShadow(TweenShadowOf(@)) IN <<shadow.ink>> \o shadow.sizes]
  ELSE [like EXCEPT !.args = <<[TweenFilterArgs(like)[1] EXCEPT !.n = IF name \in TweenOnes THEN OneNum ELSE PosZero]>>]
TweenFilter(way, a, b) ==
  LET name == WebLower(a.v)
      one == TweenFilterArgs(a)
      two == TweenFilterArgs(b)
      shadow == TweenShadow(way, TweenShadowOf(a.args), TweenShadowOf(b.args))
      Least(size) == IF size.t = "number" /\ NumLess(size.n, PosZero) THEN [size EXCEPT !.n = PosZero] ELSE size
      isOne == name \in TweenOnes /\ one[1].t = "number" /\ two[1].t = "number"
      args == IF isOne THEN <<CssNumberOf(TweenMixOne(way, one[1].n, two[1].n), <<>>)>> ELSE TweenParts(way, one, two)
  IN IF a.t # "function" \/ b.t # "function" THEN Absent ELSE IF name # WebLower(b.v) THEN Absent
     ELSE IF name = N("drop-shadow") THEN IF shadow = Absent THEN Absent ELSE [a EXCEPT !.args = <<shadow.ink, shadow.sizes[1], shadow.sizes[2], Least(shadow.sizes[3])>>]
     ELSE IF args = Absent THEN Absent ELSE [a EXCEPT !.args = args]
TweenFilters(way, a, b) ==
  LET list == IF way.k = "add" THEN TweenItems(a) \o TweenItems(b) ELSE TweenPadded(way, TweenItems(a), TweenItems(b), TweenFilter, TweenNoFilter) IN
  IF list = Absent THEN Absent ELSE IF list = <<>> THEN TweenNone ELSE list

\* Turns about an axis, each [axis, angle] in degrees, and as quaternions <<x, y, z, w>> (CSS Transforms 2 §14).
TweenAxisOf(x, y, z) ==
  LET size == MathHypot(<<x, y, z>>) IN IF NumIsZero(size) THEN <<PosZero, PosZero, OneNum>> ELSE <<NumDiv(x, size), NumDiv(y, size), NumDiv(z, size)>>
TweenDot(a, b) == WebFold(LAMBDA sum, i : NumAdd(sum, NumMul(a[i], b[i])), PosZero, [i \in DOMAIN a |-> i])
TweenQuaternion(turn) ==
  LET half == MatrixRadians(NumDiv(turn.angle, NumFromInt(2)))
      sine == MathSin(half)
  IN <<NumMul(turn.axis[1], sine), NumMul(turn.axis[2], sine), NumMul(turn.axis[3], sine), MathCos(half)>>
TweenTurnOf(q) == IF NumLess(MathHypot(<<q[1], q[2], q[3]>>), StrToNum(N("0.000001"))) THEN [axis |-> <<PosZero, PosZero, OneNum>>, angle |-> PosZero] ELSE [axis |-> TweenAxisOf(q[1], q[2], q[3]), angle |-> NumDiv(NumMul(NumMul(NumFromInt(2), MathAtan2(MathHypot(<<q[1], q[2], q[3]>>), q[4])), NumFromInt(180)), MatrixPi)]
TweenHamilton(a, b) ==
  LET Sum(x, y, z, w) == NumAdd(NumAdd(x, y), NumAdd(z, w)) IN
  <<Sum(NumMul(a[4], b[1]), NumMul(a[1], b[4]), NumMul(a[2], b[3]), NumNeg(NumMul(a[3], b[2]))),
    Sum(NumMul(a[4], b[2]), NumMul(a[2], b[4]), NumMul(a[3], b[1]), NumNeg(NumMul(a[1], b[3]))),
    Sum(NumMul(a[4], b[3]), NumMul(a[3], b[4]), NumMul(a[1], b[2]), NumNeg(NumMul(a[2], b[1]))),
    Sum(NumMul(a[4], b[4]), NumNeg(NumMul(a[1], b[1])), NumNeg(NumMul(a[2], b[2])), NumNeg(NumMul(a[3], b[3])))>>
TweenSlerp(way, a, b) ==
  LET product == CssClamp(TweenDot(a, b), -1, 1)
      theta == MathAcos(product)
      w == NumDiv(MathSin(NumMul(way.p, theta)), MathSqrt(NumSub(OneNum, NumMul(product, product))))
      rest == NumSub(MathCos(NumMul(way.p, theta)), NumMul(product, w))
  IN IF way.k # "between" THEN TweenHamilton(a, b) ELSE IF NumAbs(product) = OneNum THEN a ELSE [i \in 1..4 |-> NumAdd(NumMul(a[i], rest), NumMul(b[i], w))] \o <<>>
TweenTurn(way, a, b) ==
  LET axis == IF NumIsZero(a.angle) THEN b.axis ELSE a.axis
      \* The one that a matrix of the turn is taken apart to (CSS Transforms 2, "decomposing a 3D matrix").
      Upright(turn) == LET four == TweenQuaternion(turn) IN IF NumLess(four[4], PosZero) THEN [i \in 1..4 |-> NumNeg(four[i])] \o <<>> ELSE four
  IN IF TweenIsAcross(a, b) THEN TweenTurnOf(TweenSlerp(way, Upright(a), Upright(b))) ELSE [axis |-> axis, angle |-> TweenMix(way, a.angle, b.angle)]
\* Whether two turns go around different axes.
TweenIsAcross(a, b) ==
  LET IsNear(x, y) == NumLess(NumAbs(NumSub(x, y)), StrToNum(N("0.000001")))
  IN ~NumIsZero(a.angle) /\ ~NumIsZero(b.angle) /\ \E i \in 1..3 : ~IsNear(a.axis[i], b.axis[i])
TweenTurnParts(turn) == [i \in 1..3 |-> CssNumberOf(turn.axis[i], <<>>)] \o <<CssNumberOf(turn.angle, N("deg"))>>

\* A plane matrix taken apart, and put together again (CSS Transforms 1 §12.1).
TweenSplitPlane(m) ==
  LET size == NumSub(NumMul(m[1], m[6]), NumMul(m[2], m[5]))
      isFlipped == NumLess(size, PosZero)
      isFirst == NumLess(m[1], m[6])
      Signed(n, isDown) == IF isDown THEN NumNeg(n) ELSE n
      wide == Signed(MathHypot(<<m[1], m[2]>>), isFlipped /\ isFirst)
      high == Signed(MathHypot(<<m[5], m[6]>>), isFlipped /\ ~isFirst)
      ax == NumDiv(m[1], wide)
      ay == NumDiv(m[2], wide)
      bx == NumDiv(m[5], high)
      by == NumDiv(m[6], high)
      Cross(p, q, u, v) == NumAdd(NumMul(p, q), NumMul(u, v))
  IN IF NumIsZero(size) \/ ~NumIsFinite(size) THEN Absent
     ELSE [move |-> <<m[13], m[14]>>, scale |-> <<wide, high>>, angle |-> NumDiv(NumMul(MathAtan2(ay, ax), NumFromInt(180)), MatrixPi),
           rest |-> <<Cross(ax, ax, ay, ay), PosZero, Cross(ax, bx, ay, by), Cross(ax, by, NumNeg(ay), bx)>>]
TweenJoinPlane(parts) ==
  LET skewed == MatrixOf2D(parts.rest \o <<PosZero, PosZero>>) IN
  MatrixTimes(MatrixTimes(MatrixTimes(MatrixMove(parts.move[1], parts.move[2], PosZero), MatrixTurn(parts.angle)), skewed), MatrixScale(parts.scale[1], parts.scale[2], OneNum))
TweenPlanes(way, one, two) ==
  LET a == TweenSplitPlane(one.m)
      b == TweenSplitPlane(two.m)
      Below(x) == NumLess(x, PosZero)
      isTurned == way.k = "between" /\ ((Below(a.scale[1]) /\ Below(b.scale[2])) \/ (Below(a.scale[2]) /\ Below(b.scale[1])))
      half == NumFromInt(180)
      whole == NumFromInt(360)
      first == IF isTurned THEN [a EXCEPT !.scale = <<NumNeg(@[1]), NumNeg(@[2])>>, !.angle = IF Below(@) THEN NumAdd(@, half) ELSE NumSub(@, half)] ELSE a
      angleA == IF NumIsZero(first.angle) THEN whole ELSE first.angle
      angleB == IF NumIsZero(b.angle) THEN whole ELSE b.angle
      isFar == NumLess(half, NumAbs(NumSub(angleA, angleB)))
      angle == IF way.k # "between" THEN NumAdd(a.angle, b.angle) ELSE TweenMix(way, IF isFar /\ NumLess(angleB, angleA) THEN NumSub(angleA, whole) ELSE angleA, IF isFar /\ ~NumLess(angleB, angleA) THEN NumSub(angleB, whole) ELSE angleB)
      Pair(x, y) == [i \in 1..2 |-> TweenMix(way, x[i], y[i])] \o <<>>
      rest == [i \in 1..4 |-> IF i \in {1, 4} THEN TweenMixOne(way, first.rest[i], b.rest[i]) ELSE TweenMix(way, first.rest[i], b.rest[i])] \o <<>>
  IN IF a = Absent \/ b = Absent THEN Absent
     ELSE TweenJoinPlane([move |-> Pair(first.move, b.move), scale |-> <<TweenMixOne(way, first.scale[1], b.scale[1]), TweenMixOne(way, first.scale[2], b.scale[2])>>, angle |-> angle, rest |-> rest])

\* The same for a matrix in space (CSS Transforms 2 §13.1), whose rows are its images of the axes.
TweenCrossed(a, b) == <<NumSub(NumMul(a[2], b[3]), NumMul(a[3], b[2])), NumSub(NumMul(a[3], b[1]), NumMul(a[1], b[3])), NumSub(NumMul(a[1], b[2]), NumMul(a[2], b[1]))>>
TweenSplit(given) ==
  LET m == [i \in 1..16 |-> NumDiv(given[i], given[16])]
      At(row) == <<m[4 * row - 3], m[4 * row - 2], m[4 * row - 1]>>
      Over(row, size) == [i \in 1..3 |-> NumDiv(row[i], size)] \o <<>>
      Less(row, other, share) == [i \in 1..3 |-> NumSub(row[i], NumMul(other[i], share))] \o <<>>
      flat == [m EXCEPT ![4] = PosZero, ![8] = PosZero, ![12] = PosZero]
      back == MatrixInverse([m |-> flat, is2D |-> FALSE]).m
      isFar == \E i \in {4, 8, 12} : ~NumIsZero(m[i])
      last == <<m[4], m[8], m[12], OneNum>>
      view == IF isFar THEN [i \in 1..4 |-> TweenDot(last, [k \in 1..4 |-> back[4 * i - 4 + k]])] \o <<>> ELSE <<PosZero, PosZero, PosZero, OneNum>>
      one == Over(At(1), MathHypot(At(1)))
      xy == TweenDot(one, At(2))
      second == Less(At(2), one, xy)
      two == Over(second, MathHypot(second))
      xz == TweenDot(one, At(3))
      third == Less(At(3), one, xz)
      yz == TweenDot(two, third)
      fourth == Less(third, two, yz)
      three == Over(fourth, MathHypot(fourth))
      isFlipped == NumLess(TweenDot(one, TweenCrossed(two, three)), PosZero)
      Signed(n) == IF isFlipped THEN NumNeg(n) ELSE n
      r == [i \in 1..3 |-> [k \in 1..3 |-> Signed(<<one, two, three>>[i][k])]]
      Root(x, y, z) == NumDiv(MathSqrt(MathMax2(NumAdd(NumAdd(OneNum, x), NumAdd(y, z)), PosZero)), NumFromInt(2))
      Side(n, isDown) == IF isDown THEN NumNeg(n) ELSE n
      x == Side(Root(r[1][1], NumNeg(r[2][2]), NumNeg(r[3][3])), NumLess(r[2][3], r[3][2]))
      y == Side(Root(NumNeg(r[1][1]), r[2][2], NumNeg(r[3][3])), NumLess(r[3][1], r[1][3]))
      z == Side(Root(NumNeg(r[1][1]), NumNeg(r[2][2]), r[3][3]), NumLess(r[1][2], r[2][1]))
      volume == TweenDot(At(1), TweenCrossed(At(2), At(3)))
  IN IF NumIsZero(given[16]) THEN Absent ELSE IF NumIsZero(volume) \/ ~NumIsFinite(volume) THEN Absent
     ELSE [move |-> <<m[13], m[14], m[15]>>, scale |-> <<Signed(MathHypot(At(1))), Signed(MathHypot(second)), Signed(MathHypot(fourth))>>,
           skew |-> <<NumDiv(xy, MathHypot(second)), NumDiv(xz, MathHypot(fourth)), NumDiv(yz, MathHypot(fourth))>>, view |-> view, turn |-> <<x, y, z, Root(r[1][1], r[2][2], r[3][3])>>]
TweenJoin(parts) ==
  LET Solid(m) == [m |-> m, is2D |-> FALSE]
      far == Solid([MatrixUnit EXCEPT ![4] = parts.view[1], ![8] = parts.view[2], ![12] = parts.view[3], ![16] = parts.view[4]])
      turn == TweenTurnOf(parts.turn)
      spun == MatrixSpin(turn.axis[1], turn.axis[2], turn.axis[3], turn.angle)
      skewed == MatrixTimes(Solid([MatrixUnit EXCEPT ![10] = parts.skew[3]]), MatrixTimes(Solid([MatrixUnit EXCEPT ![9] = parts.skew[2]]), Solid([MatrixUnit EXCEPT ![5] = parts.skew[1]])))
  IN MatrixTimes(MatrixTimes(MatrixTimes(MatrixTimes(far, MatrixMove(parts.move[1], parts.move[2], parts.move[3])), spun), skewed), MatrixScale(parts.scale[1], parts.scale[2], parts.scale[3]))
TweenSolids(way, one, two) ==
  LET a == TweenSplit(one.m)
      b == TweenSplit(two.m)
      Each(x, y) == [i \in DOMAIN x |-> TweenMix(way, x[i], y[i])] \o <<>>
  IN IF a = Absent \/ b = Absent THEN Absent
     ELSE TweenJoin([move |-> Each(a.move, b.move), scale |-> [i \in 1..3 |-> TweenMixOne(way, a.scale[i], b.scale[i])] \o <<>>, skew |-> Each(a.skew, b.skew),
                     view |-> [i \in 1..4 |-> IF i = 4 THEN TweenMixOne(way, a.view[4], b.view[4]) ELSE TweenMix(way, a.view[i], b.view[i])] \o <<>>, turn |-> TweenSlerp(way, a.turn, b.turn)])
\* The two matrices of lists of functions as one function, or Absent where one has no inverse. Lists with percentages
\* wait for the size of the box, as a function that no style can have.
TweenMatrixPart(way, a, b) ==
  LET Text(parts) == CssText(IF parts = <<>> THEN TweenNone ELSE parts)
      got == TweenMatrix(way, LayoutMatrix(Text(a), 0, 0), LayoutMatrix(Text(b), 0, 0))
      isWaiting == <<37>> \in CssPartUnits(a \o b) \/ TweenIsMixed(a \o b)
  IN IF isWaiting THEN [t |-> "raw", v |-> TweenMixName \o (IF way.k = "between" THEN NumToString(way.p) ELSE N("accumulate")) \o N(", (") \o Text(a) \o N("), (") \o Text(b) \o N("))")]
     ELSE IF got = Absent THEN Absent ELSE [t |-> "raw", v |-> MatrixText(got)]
TweenMixName == N("-mix(")
TweenIsMixed(parts) == \E i \in DOMAIN parts : IF parts[i].t = "raw" THEN FetchStarts(parts[i].v, TweenMixName) ELSE FALSE
TweenMatrix(way, one, two) == IF one.is2D /\ two.is2D THEN TweenPlanes(way, one, two) ELSE TweenSolids(way, one, two)
\* The matrix of such a function, which jumps where one of the two has no inverse.
TweenMixed(token, w, h) ==
  LET items == CssSplit(token.args, 1, 1, <<>>)
      first == CssNoSpace(items[1])[1]
      way == IF first.t = "ident" THEN TweenWay(N("accumulate")) ELSE TweenBetween(StrToNum(first.raw))
      Of(i) == LayoutMatrix(CssRawText(CssNoSpace(items[i])[1].args), w, h)
      one == Of(2)
      two == Of(3)
      got == TweenMatrix(way, one, two)
  IN IF got = Absent THEN TweenJump(way, one, two) ELSE got

\* Transform lists (CSS Transforms 1 §11).
TweenMoves == {N("translate"), N("translatex"), N("translatey"), N("translatez"), N("translate3d")}
TweenScales == {N("scale"), N("scalex"), N("scaley"), N("scalez"), N("scale3d")}
TweenTurns == {N("rotate"), N("rotatex"), N("rotatey"), N("rotatez"), N("rotate3d")}
TweenMatrices == {N("matrix"), N("matrix3d"), N("perspective")}
TweenFamily(name) == CASE name \in TweenMoves -> N("translate") [] name \in TweenScales -> N("scale") [] name \in TweenTurns -> N("rotate") [] name = N("matrix3d") -> N("matrix") [] OTHER -> name
TweenSizes(part) == SelectSeq(part.args, LAMBDA arg : arg # CssChar(44))
TweenFunction(name, args) == [t |-> "function", v |-> name, args |-> SvgJoin([i \in DOMAIN args |-> <<args[i]>>], <<CssChar(44)>>)]
\* The three arguments of a move or a scale.
TweenThree(part, rest) ==
  LET name == WebLower(part.v)
      args == TweenSizes(part)
      last == name[Len(name)]
  IN CASE last = 120 -> <<args[1], rest, rest>> [] last = 121 -> <<rest, args[1], rest>> [] last = 122 -> <<rest, rest, args[1]>> [] Len(args) = 1 -> <<args[1], IF rest.unit = <<>> THEN args[1] ELSE rest, rest>> [] Len(args) = 2 -> args \o <<rest>> [] OTHER -> args
TweenTurnOfPart(part) ==
  LET name == WebLower(part.v)
      args == TweenSizes(part)
      axis == CASE name = N("rotatex") -> <<OneNum, PosZero, PosZero>> [] name = N("rotatey") -> <<PosZero, OneNum, PosZero>> [] name = N("rotate3d") -> TweenAxisOf(args[1].n, args[2].n, args[3].n) [] OTHER -> <<PosZero, PosZero, OneNum>>
      isStill == name = N("rotate3d") /\ (IF name = N("rotate3d") THEN \A i \in 1..3 : NumIsZero(args[i].n) ELSE FALSE)
  IN [axis |-> axis, angle |-> IF isStill THEN PosZero ELSE args[Len(args)].n]
TweenStep(way, a, b) ==
  LET name == WebLower(a.v)
      other == WebLower(b.v)
      family == TweenFamily(name)
      isAlike == name = other /\ Len(a.args) = Len(b.args)
      zero == IF family = N("scale") THEN CssNumberOf(OneNum, <<>>) ELSE CssNumberOf(PosZero, N("px"))
      one == TweenThree(a, zero)
      two == TweenThree(b, zero)
      Pair(x, y) == IF family = N("scale") THEN CssNumberOf(TweenMixOne(way, CssAsNumber(x).n, CssAsNumber(y).n), <<>>) ELSE TweenPart(way, x, y)
      own == [i \in DOMAIN TweenSizes(a) |-> Pair(TweenSizes(a)[i], TweenSizes(b)[i])] \o <<>>
      three == [i \in 1..3 |-> Pair(one[i], two[i])] \o <<>>
      isFlat == one[3] = zero /\ two[3] = zero /\ {name, other} \cap {N("translate3d"), N("scale3d"), N("translatez"), N("scalez")} = {}
      turn == TweenTurn(way, TweenTurnOfPart(a), TweenTurnOfPart(b))
      Far(part) == LET arg == part.args[1] IN IF arg.t = "word" THEN PosZero ELSE NumDiv(OneNum, MathMax2(arg.n, OneNum))
      far == TweenMix(way, Far(a), Far(b))
      isLevel == {name, other} \subseteq {N("rotate"), N("rotatez")}
  IN CASE family \in {N("translate"), N("scale")} -> IF isAlike THEN TweenFunction(a.v, own) ELSE IF isFlat THEN TweenFunction(family, SubSeq(three, 1, 2)) ELSE TweenFunction(IF family = N("translate") THEN N("translate3d") ELSE N("scale3d"), three)
       [] family = N("rotate") -> IF (isAlike /\ name # N("rotate3d")) \/ isLevel THEN TweenFunction(a.v, <<CssNumberOf(TweenMix(way, TweenTurnOfPart(a).angle, TweenTurnOfPart(b).angle), N("deg"))>>) ELSE TweenFunction(N("rotate3d"), TweenTurnParts(turn))
       [] family = N("matrix") -> TweenMatrixPart(way, <<a>>, <<b>>)
       [] name = N("perspective") -> TweenFunction(a.v, <<IF NumLess(PosZero, far) THEN CssNumberOf(NumDiv(OneNum, far), N("px")) ELSE CssWord(N("none"))>>)
       [] OTHER -> LET zeros == <<CssNumberOf(PosZero, N("deg")), CssNumberOf(PosZero, N("deg"))>>
                       Filled(part) == LET args == TweenSizes(part) IN IF Len(args) = 1 /\ name = N("skew") THEN args \o SubSeq(zeros, 2, 2) ELSE args
                   IN TweenFunction(a.v, TweenParts(way, Filled(a), Filled(b)))
TweenStill(like) ==
  LET name == WebLower(like.v)
      n == IF name \in TweenScales THEN OneNum ELSE PosZero
      Zeroed(arg) == CASE arg.t = "number" -> [arg EXCEPT !.n = n] [] arg.t = "math" -> CssNumberOf(n, N("px")) [] OTHER -> arg
  IN CASE like.t = "raw" -> TweenFunction(N("matrix"), [i \in 1..6 |-> CssNumberOf(MatrixUnit[MatrixPlane[i]], <<>>)])
       [] name = N("rotate3d") -> [like EXCEPT !.args[Len(like.args)].n = PosZero]
       [] name = N("matrix") -> TweenFunction(like.v, [i \in 1..6 |-> CssNumberOf(MatrixUnit[MatrixPlane[i]], <<>>)])
       [] name = N("matrix3d") -> TweenFunction(like.v, [i \in 1..16 |-> CssNumberOf(MatrixUnit[i], <<>>)])
       [] name = N("perspective") -> [like EXCEPT !.args = TweenNone]
       [] OTHER -> [like EXCEPT !.args = [i \in DOMAIN @ |-> Zeroed(@[i])]]
TweenIsUnlike(one, other) == IF "raw" \in {one.t, other.t} THEN TRUE ELSE TweenFamily(WebLower(one.v)) # TweenFamily(WebLower(other.v))
TweenTransforms(way, a, b) ==
  LET one == TweenItems(a)
      two == TweenItems(b)
      count == LayoutMax(Len(one), Len(two))
      first == one \o [i \in 1..(count - Len(one)) |-> TweenStill(two[Len(one) + i])]
      second == two \o [i \in 1..(count - Len(two)) |-> TweenStill(one[Len(two) + i])]
      apart == {i \in 1..count : TweenIsUnlike(first[i], second[i])}
      at == IF apart = {} THEN count + 1 ELSE CHOOSE i \in apart : \A j \in apart : i <= j
      steps == [i \in 1..(at - 1) |-> TweenStep(way, first[i], second[i])] \o <<>>
      rest == IF at > count THEN <<>> ELSE <<TweenMatrixPart(way, SubSeq(first, at, count), SubSeq(second, at, count))>>
      all == steps \o rest
  IN IF way.k = "add" THEN IF one \o two = <<>> THEN TweenNone ELSE one \o two ELSE IF count = 0 THEN TweenNone ELSE IF \E i \in DOMAIN all : all[i] = Absent THEN Absent ELSE all

\* The properties for one transform each.
TweenTurned(parts) ==
  LET n == Len(parts)
      Axis(word) == CASE word = <<120>> -> <<OneNum, PosZero, PosZero>> [] word = <<121>> -> <<PosZero, OneNum, PosZero>> [] OTHER -> <<PosZero, PosZero, OneNum>>
      axis == CASE n = 4 -> TweenAxisOf(parts[1].n, parts[2].n, parts[3].n) [] n = 2 -> Axis(WebLower(parts[1].v)) [] OTHER -> Axis(<<122>>)
  IN IF parts = TweenNone THEN [axis |-> Axis(<<122>>), angle |-> PosZero] ELSE [axis |-> axis, angle |-> parts[n].n]
TweenRotate(way, a, b) ==
  LET turn == TweenTurn(way, TweenTurned(a), TweenTurned(b))
      isLevel == NumIsZero(turn.axis[1]) /\ NumIsZero(turn.axis[2])
  IN IF a = TweenNone /\ b = TweenNone THEN a ELSE IF isLevel THEN <<CssNumberOf(IF NumLess(turn.axis[3], PosZero) THEN NumNeg(turn.angle) ELSE turn.angle, N("deg"))>> ELSE TweenTurnParts(turn)
TweenScale(way, a, b) ==
  LET one == CssNumberOf(OneNum, <<>>)
      Of(parts) == IF parts = TweenNone THEN <<one, one>> ELSE IF Len(parts) = 1 THEN parts \o parts ELSE parts
      first == Of(a)
      second == Of(b)
      size == LayoutMax(Len(first), Len(second))
      Number(parts, i) == IF i > Len(parts) THEN OneNum ELSE CssAsNumber(parts[i]).n
      Pair(x, y) == IF way.k = "add" THEN NumMul(x, y) ELSE TweenMixOne(way, x, y)
  IN IF a = TweenNone /\ b = TweenNone THEN a ELSE [i \in 1..size |-> CssNumberOf(Pair(Number(first, i), Number(second, i)), <<>>)] \o <<>>
TweenMoved(parts, size) == LET own == IF parts = TweenNone THEN <<>> ELSE parts IN own \o [i \in 1..(size - Len(own)) |-> CssNumberOf(PosZero, N("px"))]
\* Whether a length goes to a percentage. Its end of the move is written with that share.
TweenIsLeaning(a, b) == <<37>> \notin CssPartUnits(<<a>>) /\ <<37>> \in CssPartUnits(<<b>>)
TweenTranslate(way, a, b) ==
  LET size == LayoutMax(Len(a), Len(b))
      one == TweenMoved(a, size)
      two == TweenMoved(b, size)
      End(x, y) == IF ~TweenIsLeaning(x, y) THEN x ELSE IF x.t = "number" /\ (IF x.t = "number" THEN NumIsZero(x.n) ELSE FALSE) THEN CssNumberOf(PosZero, <<37>>) ELSE TweenPart(TweenBetween(PosZero), x, y)
  IN IF a = TweenNone /\ b = TweenNone THEN a
     ELSE IF way.k = "between" /\ way.p \in {PosZero, OneNum} THEN [i \in 1..size |-> IF way.p = OneNum THEN End(two[i], one[i]) ELSE End(one[i], two[i])] \o <<>>
     ELSE TweenParts(way, one, two)

\* Values with the parts that their shortest form leaves out.
TweenPairs == {N("border-spacing"), N("border-top-left-radius"), N("border-top-right-radius"), N("border-bottom-right-radius"), N("border-bottom-left-radius"), N("text-decoration-inset")}
TweenFours == {N("border-image-width"), N("border-image-outset"), N("border-image-slice"), N("mask-border-width"), N("mask-border-outset"), N("mask-border-slice")}
TweenFour(list) == IF list = <<>> THEN list ELSE LET At(i) == IF i \in DOMAIN list THEN list[i] ELSE IF i = 4 /\ Len(list) > 1 THEN list[2] ELSE IF i = 3 THEN list[1] ELSE IF i = 2 THEN list[1] ELSE list[1] IN <<At(1), At(2), At(3), At(4)>>
TweenBox(args) ==
  LET round == {i \in DOMAIN args : args[i] = CssWord(N("round"))}
      at == IF round = {} THEN Len(args) + 1 ELSE CHOOSE i \in round : TRUE
      corners == SubSeq(args, at + 1, Len(args))
      slash == {i \in DOMAIN corners : corners[i] = CssChar(47)}
      cut == IF slash = {} THEN Len(corners) + 1 ELSE CHOOSE i \in slash : TRUE
      across == IF corners = <<>> THEN <<CssNumberOf(PosZero, N("px"))>> ELSE SubSeq(corners, 1, cut - 1)
  IN TweenFour(SubSeq(args, 1, at - 1)) \o <<CssWord(N("round"))>> \o TweenFour(across) \o <<CssChar(47)>> \o TweenFour(IF slash = {} THEN across ELSE SubSeq(corners, cut + 1, Len(corners)))
TweenWhole(name, parts) ==
  LET sizes == SelectSeq(parts, LAMBDA part : part # CssWord(N("fill")))
      fill == SelectSeq(parts, LAMBDA part : part = CssWord(N("fill")))
      slant == CssNumberOf(NumFromInt(14), N("deg"))
  IN CASE name \in TweenPairs /\ Len(parts) = 1 -> IF TweenIsAuto(parts) THEN parts ELSE parts \o parts
       [] name \in TweenFours -> TweenFour(sizes) \o fill
       [] name = N("font-style") -> IF parts = <<CssWord(N("normal"))>> THEN <<CssWord(N("oblique")), CssNumberOf(PosZero, N("deg"))>> ELSE IF parts = <<CssWord(N("oblique"))>> THEN Append(parts, slant) ELSE parts
       [] name = N("offset-rotate") /\ parts = <<CssWord(N("auto"))>> -> Append(parts, CssNumberOf(PosZero, N("deg")))
       [] name = N("transform-origin") /\ Len(parts) = 2 -> Append(parts, CssNumberOf(PosZero, N("px")))
       [] OTHER -> [i \in DOMAIN parts |-> IF parts[i].t # "function" THEN parts[i] ELSE IF WebLower(parts[i].v) = N("inset") THEN [parts[i] EXCEPT !.args = TweenBox(@)]
                                          ELSE IF WebLower(parts[i].v) = N("polygon") THEN [parts[i] EXCEPT !.args = TweenPolygon(@)] ELSE parts[i]] \o <<>>
\* Tracks combine one by one, and keep the line names of the value that is nearer (CSS Grid 2 §7.2).
TweenTracks(way, a, b) ==
  LET IsTrack(part) == part.t # "block"
      one == SelectSeq(a, IsTrack)
      two == SelectSeq(b, IsTrack)
      IsFlexible(part) == IF part.t = "number" THEN WebLower(part.unit) = N("fr") ELSE FALSE
      Jump(x, y) == TweenJump(way, x, y)
      Args(x, y) == [i \in DOMAIN x.args |-> IF TweenIsSize(x.args[i]) /\ IsFlexible(x.args[i]) = IsFlexible(y.args[i]) THEN LET part == TweenPart(way, x.args[i], y.args[i]) IN IF part = Absent THEN Jump(x.args[i], y.args[i]) ELSE part ELSE Jump(x.args[i], y.args[i])] \o <<>>
      Repeated(x, y) == LET rest == TweenTracks(way, SubSeq(x.args, 3, Len(x.args)), SubSeq(y.args, 3, Len(y.args))) IN IF x.args[1].t # "number" \/ x.args[1] # y.args[1] \/ rest = Absent THEN Absent ELSE [x EXCEPT !.args = SubSeq(@, 1, 2) \o rest]
      Pair(x, y) ==
        LET isAlike == x.t = "function" /\ y.t = "function" /\ (IF x.t = "function" /\ y.t = "function" THEN WebLower(x.v) = WebLower(y.v) ELSE FALSE)
            IsRepeat(part) == IF part.t = "function" THEN WebLower(part.v) = N("repeat") ELSE FALSE
            part == IF TweenIsSize(x) /\ TweenIsSize(y) /\ IsFlexible(x) = IsFlexible(y) THEN TweenPart(way, x, y) ELSE Absent
        IN IF IsRepeat(x) \/ IsRepeat(y) THEN IF isAlike THEN Repeated(x, y) ELSE Absent ELSE IF isAlike THEN IF Len(x.args) = Len(y.args) THEN [x EXCEPT !.args = Args(x, y)] ELSE Jump(x, y) ELSE IF part = Absent THEN Jump(x, y) ELSE part
      list == [i \in DOMAIN one |-> Pair(one[i], two[i])] \o <<>>
      near == Jump(a, b)
      Place(i) == Len(SelectSeq(SubSeq(near, 1, i), IsTrack))
  IN IF Len(one) # Len(two) THEN Absent ELSE IF \E i \in DOMAIN list : list[i] = Absent THEN Absent ELSE [i \in DOMAIN near |-> IF IsTrack(near[i]) THEN list[Place(i)] ELSE near[i]] \o <<>>
\* The shape of a corner, whose parameter goes by where the middle of its curve is (CSS Borders 4 §3.4).
TweenCorner(way, a, b) ==
  LET Raised(n) == NumExp(TweenHalf, NumDiv(OneNum, NumExp(NumFromInt(2), n)))
      Middle(part) == LET arg == part.args[1] IN IF arg.t = "word" THEN IF arg.v[1] = 45 THEN PosZero ELSE OneNum ELSE IF NumLess(arg.n, PosZero) THEN NumSub(OneNum, Raised(NumNeg(arg.n))) ELSE Raised(arg.n)
      middle == CssClamp(TweenMix(way, Middle(a[1]), Middle(b[1])), 0, 1)
      isIn == NumLess(middle, TweenHalf)
      size == NumDiv(MathLogarithm("log", NumDiv(MathLogarithm("log", TweenHalf), MathLogarithm("log", IF isIn THEN NumSub(OneNum, middle) ELSE middle))), MathLogarithm("log", NumFromInt(2)))
      arg == CASE NumIsZero(middle) -> CssWord(N("-infinity")) [] middle = OneNum -> CssWord(N("infinity")) [] middle = TweenHalf -> CssNumberOf(PosZero, <<>>) [] OTHER -> CssNumberOf(IF isIn THEN NumNeg(size) ELSE size, <<>>)
  IN IF way.k # "between" \/ a[1].t # "function" \/ b[1].t # "function" THEN TweenParts(way, a, b) ELSE <<[a[1] EXCEPT !.args = <<arg>>]>>
TweenIsCorner(name) == name \in {N("corner-top-left-shape"), N("corner-top-right-shape"), N("corner-bottom-left-shape"), N("corner-bottom-right-shape")}
\* A ratio of width and height goes by its logarithm (CSS Sizing 4 §4.1).
TweenRatio(way, given, other) ==
  LET auto == CssWord(N("auto"))
      isAuto == given[1] = auto
      a == IF isAuto THEN Tail(given) ELSE given
      b == IF isAuto THEN Tail(other) ELSE other
      Of(parts) == IF Len(parts) \notin {1, 3} \/ (\E i \in DOMAIN parts : parts[i].t = "word") THEN Absent ELSE MathLogarithm("log", IF Len(parts) = 1 THEN parts[1].n ELSE NumDiv(parts[1].n, parts[3].n))
      one == Of(a)
      two == Of(b)
  IN IF one = Absent \/ two = Absent THEN Absent ELSE IF ~NumIsFinite(one) \/ ~NumIsFinite(two) \/ isAuto # (other[1] = auto) THEN Absent ELSE (IF isAuto THEN <<auto>> ELSE <<>>) \o <<CssNumberOf(MathExp(TweenMix(way, one, two)), <<>>), CssChar(47), CssNumberOf(OneNum, <<>>)>>
\* One of two words shows for as long as the values are between them.
TweenHeld(way, a, b, isHeld(_)) ==
  IF way.k # "between" THEN Absent ELSE IF ~isHeld(a) /\ ~isHeld(b) THEN Absent ELSE IF ~NumLess(PosZero, way.p) THEN a ELSE IF ~NumLess(way.p, OneNum) THEN b ELSE IF isHeld(a) THEN a ELSE b

TweenCombined(name, way, a, b) ==
  LET one == TweenWhole(name, a)
      two == TweenWhole(name, b)
      Shows(parts) == parts # <<CssWord(IF name = N("display") THEN N("none") ELSE N("hidden"))>>
  IN CASE name = N("visibility") -> TweenHeld(way, a, b, LAMBDA parts : parts = <<CssWord(N("visible"))>>)
       [] name = N("overlay") -> TweenHeld(way, a, b, LAMBDA parts : parts = <<CssWord(N("auto"))>>)
       [] name \in {N("display"), N("content-visibility")} -> IF Shows(a) = Shows(b) THEN Absent ELSE TweenHeld(way, a, b, Shows)
       [] name = N("transform") -> TweenTransforms(way, a, b)
       [] name = N("rotate") -> TweenRotate(way, a, b)
       [] name = N("scale") -> TweenScale(way, a, b)
       [] name = N("translate") -> TweenTranslate(way, a, b)
       [] name \in {N("box-shadow"), N("text-shadow")} -> TweenShadows(way, a, b)
       [] name \in {N("filter"), N("backdrop-filter")} -> TweenFilters(way, a, b)
       [] name = N("aspect-ratio") -> TweenRatio(way, a, b)
       [] name \in {N("grid-template-columns"), N("grid-template-rows")} -> TweenTracks(way, a, b)
       [] TweenIsCorner(name) -> TweenCorner(way, a, b)
       [] name = N("stroke-dasharray") /\ way.k # "between" -> Absent
       [] name \in TweenRules -> TweenRuled(way, a, b)
       [] name # <<>> /\ (IF name = <<>> THEN FALSE ELSE WebStyles[name].motion = "list") -> TweenLayers(way, one, two)
       [] OTHER -> TweenParts(way, one, two)
\* Parts whose numbers may be out of the range of what they're for, which a math function brings back.
TweenLoose(parts) ==
  [i \in DOMAIN parts |-> CASE parts[i].t = "number" -> [t |-> "raw", v |-> N("calc(") \o CssNumberText(parts[i].n) \o parts[i].unit \o <<41>>]
                            [] parts[i].t \in {"function", "block"} -> [parts[i] EXCEPT !.args = TweenLoose(@)] [] OTHER -> parts[i]] \o <<>>
\* An automatic inset combines with others as the length that it stands for, here a sixteenth of an em in whole
\* pixels, and at least one.
TweenIsAuto(parts) == Len(parts) = 1 /\ (IF Len(parts) = 1 THEN parts[1].t = "word" ELSE FALSE)
TweenInset(name, parts, other) ==
  IF name # N("text-decoration-inset") THEN parts ELSE IF TweenIsAuto(parts) /\ ~TweenIsAuto(other) THEN <<CssNumberOf(parts[1].size, N("px"))>> ELSE parts
\* The computed parts of a property's text, with what the shortest form leaves out.
TweenRead(s, cx, target, name, text) ==
  LET parts == CssPartsOfText(name, text)
      computed == CssAdjusted(s, cx, target, name, CssPartsComputed(s, cx, target, name, parts, WebBaseUrl(s, cx.doc)))
      ink == PseudoInk(s, cx, target)
  IN IF parts = Absent THEN Absent ELSE IF name = N("color") THEN computed ELSE IF name = N("text-decoration-inset") /\ TweenIsAuto(computed) THEN <<computed[1] @@ [size |-> MathMax2(MathFloor(NumDiv(CssFontSize(s, cx, target), NumFromInt(16))), OneNum)]>> ELSE TweenInked(computed, (CssChannelKey(N("currentcolor")) :> ink) @@ CssAbsolute)
\* A value is a text and its parts, either of which may be Absent. The node of a custom property is its syntax, or
\* Empty where it has none, and that of any other property Absent.
TweenOf(s, cx, target, name, node, text) ==
  LET parts == CssAll(node, CssNoSpace(CssTokensOf(text)))
      ink == PseudoInk(s, cx, target)
  IN
  [text |-> text, parts |-> IF node = Absent THEN LET read == TweenRead(s, cx, target, name, text) IN IF read = Absent THEN read ELSE TweenFreed(s, cx, target, name, read) ELSE IF node = Empty \/ text = Empty THEN Absent ELSE IF parts = Absent THEN Absent ELSE TweenInked(parts, (CssChannelKey(N("currentcolor")) :> ink) @@ CssAbsolute)]
\* The part of a syntax that a value has, by its place among the alternatives.
TweenChosen(node, parts) ==
  LET ts == CssNoSpace(CssTokensOf(CssText(parts)))
      fit == {i \in DOMAIN node.items : CssAll(node.items[i], ts) # Absent}
  IN IF fit = {} THEN 0 ELSE CHOOSE i \in fit : \A j \in fit : i <= j
\* Lists of a custom property, which have to be of one length (CSS Properties and Values §2.4).
TweenEach(way, a, b, isMove) ==
  LET one == CssPartLayers(a)
      two == CssPartLayers(b)
      list == [i \in DOMAIN one |-> IF isMove THEN TweenTransforms(way, one[i], two[i]) ELSE TweenParts(way, one[i], two[i])] \o <<>>
  IN IF Len(one) # Len(two) THEN Absent ELSE IF \E i \in DOMAIN list : list[i] = Absent THEN Absent ELSE SvgJoin(list, <<CssChar(44)>>)
TweenMerged(name, node, way, a, b) ==
  LET item == IF node.k = "repeat" THEN node.item ELSE node
      isMove == IF item.k = "type" THEN item.name = "transform-function" ELSE FALSE
      isComma == IF node.k = "repeat" THEN node.isComma ELSE FALSE
      isJump == WebStyles[name].motion = "discrete" /\ name \notin {N("visibility"), N("overlay"), N("display"), N("content-visibility")}
      sized == TweenCalcSizes(way, a, b)
  IN CASE a = Absent \/ b = Absent -> Absent
       [] node = Absent /\ name \in CssSizeNames -> IF sized = Empty THEN TweenCombined(name, way, a, b) ELSE sized
       [] node = Absent -> IF isJump THEN Absent ELSE TweenCombined(name, way, TweenInset(name, a, b), TweenInset(name, b, a))
       [] node.k = "one" -> LET at == TweenChosen(node, a) IN IF at = 0 \/ at # TweenChosen(node, b) THEN TweenParts(way, a, b) ELSE TweenMerged(name, node.items[at], way, a, b)
       [] isComma -> TweenEach([way EXCEPT !.k = IF isMove /\ @ = "add" THEN "accumulate" ELSE @], a, b, isMove)
       [] isMove -> TweenTransforms([way EXCEPT !.k = IF node.k # "repeat" /\ @ = "add" THEN "accumulate" ELSE @], a, b)
       [] OTHER -> TweenParts(way, a, b)
\* Whether a length goes to a percentage, whose share the sum keeps at zero.
TweenIsMixing(a, b) ==
  LET Args(part) == IF part.t # "function" THEN part.args ELSE IF WebLower(part.v) = N("inset") THEN TweenBox(part.args) ELSE part.args IN
  Len(a) = Len(b) /\ \E i \in DOMAIN a : IF TweenIsSize(a[i]) /\ TweenIsSize(b[i]) THEN TweenKindOf(a[i]) = "length" /\ TweenIsLeaning(a[i], b[i])
                                      ELSE IF {a[i].t, b[i].t} \subseteq {"function", "block"} THEN TweenIsMixing(Args(a[i]), Args(b[i])) ELSE FALSE
\* Whether a value has a path that a combination writes otherwise: as the shape() that it goes to, or with absolute commands.
TweenIsPathed(parts, other) ==
  LET Of(list) == SelectSeq(list, LAMBDA part : IF part.t = "function" THEN WebLower(part.v) \in {N("path"), N("shape")} ELSE FALSE)
      one == Of(parts)
      two == Of(other)
      text == one[1].args[Len(one[1].args)].v
  IN IF one = <<>> \/ two = <<>> THEN FALSE ELSE IF WebLower(one[1].v) = N("shape") THEN FALSE ELSE WebLower(two[1].v) = N("shape") \/ PathText(PathAbsolute(PathParse(text))) # text
\* Whether an end differs from its value even there: colors of two spaces are in Oklab, and the shorter list of
\* shadows, filters or functions is as long as the other.
TweenIsTurning(name, given, other) ==
  LET a == IF given = Absent \/ other = Absent THEN given ELSE TweenInset(name, given, other)
      b == other
      Count(parts) == LET items == TweenItems(parts) IN IF items = <<>> THEN 0 ELSE Len(CssPartLayers(items))
      spaces == {part.color.space : part \in {part \in Range(a) \cup Range(b) : part.t = "color"}}
      isMixed == spaces # {} /\ spaces # {N("rgb")}
      one == CssPartLayers(a)
      two == CssPartLayers(b)
      shared == TweenShared(Len(one), Len(two))
  IN
  IF a = Absent \/ b = Absent THEN FALSE ELSE IF TweenIsPathed(a, b) THEN TweenParts(TweenBetween(PosZero), a, b) # Absent ELSE IF name \in CssSizeNames /\ (IF name \in CssSizeNames THEN TweenCalcSizes(TweenBetween(PosZero), a, b) \notin {Empty, Absent} ELSE FALSE) THEN TRUE ELSE IF a # given \/ (name \notin {N("transform"), N("translate")} /\ TweenIsMixing(TweenWhole(name, a), TweenWhole(name, b))) THEN TRUE ELSE IF name \in {N("box-shadow"), N("text-shadow")} THEN isMixed \/ Count(a) # Count(b)
  ELSE IF name \in {N("transform"), N("filter"), N("backdrop-filter")} THEN LET first == TweenItems(a)
                                                                               second == TweenItems(b)
                                                                           IN Len(first) # Len(second) \/ (name = N("transform") /\ \E i \in 1..LayoutMin(Len(first), Len(second)) : TweenIsUnlike(first[i], second[i])) ELSE IF name \in TweenRules THEN LET start == TweenRuled(TweenBetween(PosZero), a, b) IN IF start = Absent THEN FALSE ELSE CssText(start) # CssText(a)
  ELSE IF name = N("aspect-ratio") THEN TweenRatio(TweenBetween(PosZero), a, b) # Absent ELSE IF name = N("scale") THEN (a = TweenNone) # (b = TweenNone) ELSE IF name = N("translate") THEN (a = TweenNone) # (b = TweenNone) \/ \E i \in 1..LayoutMin(Len(a), Len(b)) : TweenIsLeaning(a[i], b[i]) ELSE IF name = N("rotate") THEN TRUE
  ELSE IF (IF name \in DOMAIN WebStyles THEN WebStyles[name].motion = "list" ELSE FALSE) THEN shared # Len(one) \/ \E i \in 1..shared : TweenIsMixing(one[((i - 1) % Len(one)) + 1], two[((i - 1) % Len(two)) + 1])
  ELSE isMixed
TweenGo(name, node, way, a, b) ==
  LET parts == TweenMerged(name, node, way, a.parts, b.parts) IN
  CASE way.k = "between" /\ ((NumIsZero(way.p) /\ ~TweenIsTurning(name, a.parts, b.parts)) \/ (a.text # Absent /\ a.text = b.text)) -> a
    [] way.k = "between" /\ way.p = OneNum /\ ~TweenIsTurning(name, b.parts, a.parts) -> b
    [] OTHER -> IF parts = Absent THEN TweenJump(way, a, b) ELSE [text |-> Absent, parts |-> parts]
TweenShown(s, cx, target, name, node, value) ==
  LET text == CssText(value.parts)
      isWell == IF node = Absent THEN CssPartsOfText(name, text) # Absent ELSE CssAll(node, CssNoSpace(CssTokensOf(text))) # Absent
      fit == IF isWell THEN text ELSE CssText(TweenLoose(value.parts))
      typed == CssTyped(s, cx, target, node, CssTokensOf(fit), Absent)
  IN IF value.text # Absent THEN value.text ELSE IF TweenIsMixed(value.parts) THEN text ELSE IF node = Absent THEN CssComputedText(s, cx, target, name, fit, WebBaseUrl(s, cx.doc)) ELSE IF typed.ok THEN CssRawText(typed.ts) ELSE fit
