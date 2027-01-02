\* calc-size() (CSS Sizing 4 §7), a function part whose arguments are its basis and its calculation. The size in a calculation is a
\* length in a unit that no text can have.
CssSizeUnit == <<0>> \o N("size")
CssSizeNames == {N("width"), N("height"), N("min-width"), N("min-height"), N("max-width"), N("max-height"), N("flex-basis")}
CssSizeWords == {N("any"), N("auto"), N("content"), N("stretch"), N("contain"), N("min-content"), N("max-content"), N("fit-content")}
CssIsSizeCall(part) == part.t = "function" /\ (IF part.t = "function" THEN WebLower(part.v) = N("calc-size") ELSE FALSE)
CssSizeMath(tree) == [t |-> "math", tree |-> tree, base |-> "length", isWhole |-> FALSE, least |-> Absent, most |-> Absent]
CssSizeCall(basis, tree) == [t |-> "function", v |-> N("calc-size"), args |-> <<basis, CssChar(44), CssSizeMath(tree)>>]
CssSizeTree(part) == IF part.t = "math" THEN part.tree ELSE CssNum(part.n, part.unit)
CssSizeTokens(ts) ==
  [i \in DOMAIN ts |-> CASE ts[i].t = "ident" -> IF WebLower(ts[i].v) = N("size") THEN [t |-> "dimension", v |-> CssSizeUnit, raw |-> N("1"), value |-> 1, isSigned |-> FALSE] ELSE ts[i]
                         [] ts[i].t \in {"function", "block"} -> [ts[i] EXCEPT !.args = CssSizeTokens(@)] [] OTHER -> ts[i]] \o <<>>
CssMatchSize(ts, i) ==
  LET token == ts[i]
      sides == CssSplit(token.args, 1, 1, <<>>)
      Tree(list) ==
        LET given == CssTrim(list)
            sum == CssSumAt(given, 1, "length")
        IN IF given = <<>> THEN Absent ELSE IF sum.v = Absent \/ sum.i # Len(given) + 1 THEN Absent ELSE IF CssMathBase(sum.v, "length") = "length" THEN CssSimplified(sum.v, CssAbsolute) ELSE Absent
      first == CssNoSpace(sides[1])
      isWord == Len(first) = 1 /\ (IF CssIsType(first, 1, "ident") THEN WebLower(first[1].v) \in CssSizeWords ELSE FALSE)
      size == Tree(sides[1])
      boxed == CssAll(CssTypes["box-size"], first)
      basis == IF isWord THEN CssWord(WebLower(first[1].v)) ELSE IF size # Absent THEN CssSizeMath(size) ELSE IF ~CssIsType(first, 1, "function") THEN Absent ELSE IF boxed = Absent THEN Absent ELSE boxed[1]
      tree == Tree(IF basis = CssWord(N("any")) THEN sides[2] ELSE CssSizeTokens(sides[2]))
  IN IF token.t # "function" THEN <<>> ELSE IF WebLower(token.v) # N("calc-size") THEN <<>> ELSE IF Len(sides) # 2 THEN <<>> ELSE IF basis = Absent THEN <<>> ELSE IF tree = Absent THEN <<>>
     ELSE CssOnly(CssSizeCall(basis, tree), i)
\* The words that a basis may not be: only a limit can't be automatic, and only a flex item's size can be its content's.
CssIsWrongSize(name, part) ==
  LET basis == part.args[1] IN
  IF ~CssIsSizeCall(part) THEN FALSE ELSE (basis = CssWord(N("auto")) /\ WebStyles[name].initial = N("none")) \/ (basis = CssWord(N("content")) /\ name # N("flex-basis")) \/ CssIsWrongSize(name, basis)
CssSizeArgs(args) == [i \in DOMAIN args |-> IF args[i].t \in {"number", "math"} THEN [t |-> "raw", v |-> CssBare(CssTreeText(CssSizeTree(args[i])))] ELSE args[i]] \o <<>>
\* A calculation with a tree for its size.
CssSizeWith(node, size) ==
  CASE node.k = "num" -> IF node.unit # CssSizeUnit THEN node ELSE IF node.n = OneNum THEN size ELSE [k |-> "product", items |-> <<CssNum(node.n, <<>>), size>>]
    [] node.k \in {"channel", "part"} -> node
    [] node.k \in {"negate", "invert"} -> [node EXCEPT !.item = CssSizeWith(@, size)]
    [] OTHER -> [node EXCEPT !.items = [i \in DOMAIN @ |-> CssSizeWith(@[i], size)] \o <<>>]
CssSizeHas(node) == CssSizeUnit \in CssTreeUnits(node)
\* A basis that isn't a calc-size(), and the calculation for it. One that moves has its percentages in its calculation (§7.3).
CssSizeSplit(part, isMoving) ==
  LET basis == part.args[1]
      tree == CssSizeTree(part.args[3])
      inner == CssSizeSplit(basis, isMoving)
      own == CssSizeTree(basis)
      With(size) == IF CssSizeHas(tree) THEN CssSimplified(CssSizeWith(tree, size), CssAbsolute) ELSE tree
  IN CASE CssIsSizeCall(basis) -> [basis |-> inner.basis, tree |-> With(inner.tree)]
       [] basis.t \notin {"number", "math"} -> [basis |-> basis, tree |-> tree]
       [] <<37>> \notin CssTreeUnits(own) -> [basis |-> CssWord(N("any")), tree |-> With(own)]
       [] isMoving -> [basis |-> CssNumberOf(NumFromInt(100), <<37>>), tree |-> With(CssSimplified(own, <<37>> :> <<CssRatio(1, 100), CssSizeUnit>>))]
       [] OTHER -> [basis |-> basis, tree |-> tree]
\* Two sizes of which one is a calc-size(), or a word that may move (§7.2 and §7.4), or Empty where they're neither.
TweenCalcSizes(way, a, b) ==
  LET one == a[1]
      two == b[1]
      IsWord(part) == part.t = "word"
      IsFree(part) == "isFree" \in DOMAIN part
      Ready(part) ==
        CASE CssIsSizeCall(part) -> CssSizeSplit(part, TRUE) [] TweenIsSize(part) -> [basis |-> CssWord(N("any")), tree |-> CssSizeTree(part)]
          [] part.t = "function" -> [basis |-> part, tree |-> CssNum(OneNum, CssSizeUnit)]
          [] OTHER -> IF part.v = N("none") THEN Absent ELSE [basis |-> CssWord(part.v), tree |-> CssNum(OneNum, CssSizeUnit)]
      first == Ready(one)
      last == Ready(two)
      isAny == first.basis = CssWord(N("any"))
      Share(n, tree) == [k |-> "product", items |-> <<CssNum(n, <<>>), tree>>]
      items == IF way.k = "between" THEN <<Share(NumSub(OneNum, way.p), first.tree), Share(way.p, last.tree)>> ELSE <<first.tree, last.tree>>
  IN IF Len(a) # 1 \/ Len(b) # 1 THEN Empty
     ELSE IF ~(CssIsSizeCall(one) \/ CssIsSizeCall(two) \/ (IsFree(one) /\ TweenIsSize(two)) \/ (IsFree(two) /\ TweenIsSize(one))) THEN Empty
     ELSE IF first = Absent \/ last = Absent THEN Absent
     ELSE IF ~(isAny \/ last.basis = CssWord(N("any")) \/ first.basis = last.basis) THEN Absent
     ELSE <<CssSizeCall(IF isAny THEN last.basis ELSE first.basis, CssSimplified([k |-> "sum", items |-> items], CssAbsolute))>>
\* A keyword that can go to and from a length.
TweenFreed(s, cx, target, name, parts) ==
  IF name \notin CssSizeNames \/ Len(parts) # 1 THEN parts
  ELSE IF parts[1].t # "word" \/ parts[1] = CssWord(N("none")) THEN parts
  ELSE IF CssComputed(s, cx, target, N("interpolate-size")) = N("allow-keywords") THEN <<[isFree |-> TRUE] @@ parts[1]>> ELSE parts

\* A layout keeps a size's basis as its value, and the calculations of its sizes apart.
LayoutCalcs(values) ==
  LET names == SetToSeqFrom({name \in CssSizeNames : FetchStarts(values[name], N("calc-size("))}, <<>>)
      Add(acc, name) == LET got == CssSizeSplit(CssPartsOfText(name, values[name])[1], FALSE) IN [bases |-> (name :> CssPartText(got.basis)) @@ acc.bases, calcs |-> (name :> got.tree) @@ acc.calcs]
  IN IF names = <<>> THEN N("-calcs") :> <<>> ELSE LET all == WebFold(Add, [bases |-> <<>>, calcs |-> <<>>], names) IN (N("-calcs") :> all.calcs) @@ all.bases
LayoutUncalced(v, names) == N("-calcs") :> [name \in DOMAIN v[N("-calcs")] \ names |-> v[N("-calcs")][name]]
\* What a size property makes of the content size that its basis comes to.
LayoutCalced(v, name, size, base, extra) ==
  LET isBorder == v[N("box-sizing")] = N("border-box")
      units == (CssSizeUnit :> <<LayoutNum(IF isBorder THEN size + extra ELSE size), N("px")>>) @@ (<<37>> :> <<IF base = Absent THEN PosZero ELSE NumDiv(LayoutNum(base), NumFromInt(100)), N("px")>>) @@ CssAbsolute
      tree == CssWorkedOut(CssSimplified(v[N("-calcs")][name], units))
      used == IF tree.k # "num" THEN 0 ELSE IF NumIsNaN(tree.n) THEN 0 ELSE LayoutUnits(tree.n)
  IN IF name \notin DOMAIN v[N("-calcs")] THEN size ELSE LayoutMax(IF isBorder THEN used - extra ELSE used, 0)
