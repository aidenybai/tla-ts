\* The tokens of shaders and their preprocessor (GLSL ES 1.00 and 3.00 §3, and WebGL 1.0 "Supported GLSL Constructs"). A token is [t, v, line, row, isFirst, isGlued, hidden]:
\* t is id, with its code units in v, int, uint or float, with a number, op, with a string, bad for a character that can't be there, or end. row counts the lines
\* that a backslash doesn't join, isFirst tells the first token of one, isGlued one right after the token before it, and hidden has the macros that made it.
GlslOps ==
  (N("<<=") :> "<<=") @@ (N(">>=") :> ">>=") @@ (N("++") :> "++") @@ (N("--") :> "--") @@ (N("<=") :> "<=") @@ (N(">=") :> ">=") @@ (N("==") :> "==") @@ (N("!=") :> "!=") @@ (N("&&") :> "&&") @@ (N("||") :> "||")
  @@ (N("^^") :> "^^") @@ (N("+=") :> "+=") @@ (N("-=") :> "-=") @@ (N("*=") :> "*=") @@ (N("/=") :> "/=") @@ (N("%=") :> "%=") @@ (N("&=") :> "&=") @@ (N("|=") :> "|=") @@ (N("^=") :> "^=") @@ (N("<<") :> "<<") @@ (N(">>") :> ">>")
  @@ (N("(") :> "(") @@ (N(")") :> ")") @@ (N("[") :> "[") @@ (N("]") :> "]") @@ (N("{") :> "{") @@ (N("}") :> "}") @@ (N(".") :> ".") @@ (N(",") :> ",") @@ (N(";") :> ";") @@ (N(":") :> ":") @@ (N("?") :> "?") @@ (N("<") :> "<")
  @@ (N(">") :> ">") @@ (N("+") :> "+") @@ (N("-") :> "-") @@ (N("*") :> "*") @@ (N("/") :> "/") @@ (N("%") :> "%") @@ (N("&") :> "&") @@ (N("|") :> "|") @@ (N("^") :> "^") @@ (N("!") :> "!") @@ (N("~") :> "~") @@ (N("=") :> "=") @@ (N("#") :> "#")
GlslIsDigit(c) == c \in 48..57
GlslIsLetter(c) == c \in 97..122 \/ c \in 65..90 \/ c = 95
GlslIsWord(c) == GlslIsLetter(c) \/ GlslIsDigit(c)
GlslDigits == 48..57
GlslHexDigits == GlslDigits \cup 97..102 \cup 65..70
GlslWordParts == GlslDigits \cup 97..122 \cup 65..90 \cup {95}
\* The end of the run of some characters from i on.
GlslRun(text, i, parts) == IF i > Len(text) THEN i ELSE IF text[i] \in parts THEN GlslRun(text, i + 1, parts) ELSE i
GlslHex(units) == WebFold(LAMBDA sum, c : NumAdd(NumMul(sum, NumFromInt(16)), NumFromInt(IF c <= 57 THEN c - 48 ELSE IF c <= 70 THEN c - 55 ELSE c - 87)), PosZero, units)
GlslOctal(units) == WebFold(LAMBDA sum, c : NumAdd(NumMul(sum, NumFromInt(8)), NumFromInt(c - 48)), PosZero, units)
\* The number that begins at i: [t, v, i], with the place after it.
GlslNumber(text, i) ==
  LET whole == GlslRun(text, i, GlslDigits)
      At(k) == IF k > Len(text) THEN 0 ELSE text[k]
      isHex == At(i) = 48 /\ At(i + 1) \in {88, 120}
      hexEnd == GlslRun(text, i + 2, GlslHexDigits)
      part == IF At(whole) = 46 THEN GlslRun(text, whole + 1, GlslDigits) ELSE whole
      sign == IF At(part + 1) \in {43, 45} THEN part + 2 ELSE part + 1
      power == GlslRun(text, sign, GlslDigits)
      hasPower == At(part) \in {69, 101} /\ power > sign
      end == IF hasPower THEN power ELSE part
      isFloat == end > whole
      units == SubSeq(text, i, end - 1)
      after == IF isHex THEN hexEnd ELSE end
      isTyped == IF isFloat THEN At(after) \in {70, 102} ELSE At(after) \in {85, 117}
      last == IF isTyped THEN after + 1 ELSE after
      isOctal == ~isHex /\ At(i) = 48 /\ whole > i + 1
      value == IF isHex THEN GlslHex(SubSeq(text, i + 2, hexEnd - 1)) ELSE IF isOctal /\ ~isFloat THEN GlslOctal(units) ELSE StrToNum(IF units[1] = 46 THEN <<48>> \o units ELSE units)
      isWrong == GlslIsWord(At(last)) \/ (isHex /\ hexEnd = i + 2) \/ (isOctal /\ ~isFloat /\ \E k \in i..(whole - 1) : text[k] > 55) \/ (~isFloat /\ ~NumLess(value, StrToNum(N("4294967296"))))
  IN [t |-> IF isWrong THEN "bad" ELSE IF isFloat THEN "float" ELSE IF isTyped THEN "uint" ELSE "int", v |-> IF isWrong THEN SubSeq(text, i, GlslRun(text, last, GlslWordParts) - 1) ELSE value, i |-> last, isTyped |-> isTyped]
GlslLines(text, from, to) == Cardinality({k \in from..to : text[k] = 10})
GlslLex(text, i, line, row, isFirst, isGlued, acc) ==
  LET c == text[i]
      next == IF i < Len(text) THEN text[i + 1] ELSE 0
      wordEnd == GlslRun(text, i, GlslWordParts)
      number == GlslNumber(text, i)
      Sign(k) == SubSeq(text, i, IntegerMin(Len(text), i + k - 1))
      size == IF Sign(3) \in DOMAIN GlslOps THEN 3 ELSE IF Sign(2) \in DOMAIN GlslOps THEN 2 ELSE 1
      close == FetchFind(text, N("*/"), i + 2)
      Token(t, v) == Append(acc, [t |-> t, v |-> v, line |-> line, row |-> row, isFirst |-> isFirst, isGlued |-> isGlued, hidden |-> {}])
  IN IF i > Len(text) THEN acc
     ELSE IF c = 10 THEN GlslLex(text, i + 1, line + 1, row + 1, TRUE, FALSE, acc)
     ELSE IF c \in {9, 11, 12, 13, 32} THEN GlslLex(text, i + 1, line, row, isFirst, FALSE, acc)
     ELSE IF c = 92 /\ next = 10 THEN GlslLex(text, i + 2, line + 1, row, isFirst, isGlued, acc)
     ELSE IF c = 47 /\ next = 47 THEN GlslLex(text, GlslCommentEnd(text, i), line + GlslLines(text, i, GlslCommentEnd(text, i) - 1), row, isFirst, FALSE, acc)
     ELSE IF c = 47 /\ next = 42 THEN IF close = 0 THEN Token("bad", N("/*")) ELSE GlslLex(text, close + 2, line + GlslLines(text, i, close), row, isFirst, FALSE, acc)
     ELSE IF GlslIsLetter(c) THEN GlslLex(text, wordEnd, line, row, FALSE, TRUE, Token("id", SubSeq(text, i, wordEnd - 1)))
     ELSE IF GlslIsDigit(c) \/ (c = 46 /\ GlslIsDigit(next)) THEN GlslLex(text, number.i, line, row, FALSE, TRUE, [Token(number.t, number.v) EXCEPT ![Len(acc) + 1] = [isTyped |-> number.isTyped] @@ @])
     ELSE IF <<c>> \in DOMAIN GlslOps \/ size > 1 THEN GlslLex(text, i + size, line, row, FALSE, TRUE, Token("op", GlslOps[Sign(size)]))
     ELSE GlslLex(text, i + 1, line, row, FALSE, TRUE, Token("bad", <<c>>))
\* The line feed that ends a comment, where a backslash before one joins the next line.
GlslCommentEnd(text, i) == LET found == FetchFind(text, <<10>>, i) end == IF found = 0 THEN Len(text) + 1 ELSE found IN IF end <= Len(text) /\ text[end - 1] = 92 THEN GlslCommentEnd(text, end + 1) ELSE end

\* The preprocessor. Its state st has macros, a function from names to [params, body], with Absent or a list of names, conditions, a stack of
\* [isOn, wasOn, hasElse, isInside], out, errors, a list of [line, text], version, shift, which #line changes, and extensions, the behaviors by name.
GlslIs(token, v) == token.t = "op" /\ token.v = v
GlslIsId(token, v) == token.t = "id" /\ token.v = v
GlslEndToken == [t |-> "end", v |-> "end", line |-> 0, row |-> 0, isFirst |-> TRUE, isGlued |-> FALSE, hidden |-> {}]
GlslAt(ts, i) == IF i > Len(ts) THEN GlslEndToken ELSE ts[i]
GlslText(token) == CASE token.t = "id" -> token.v [] token.t = "bad" -> token.v [] token.t = "op" -> (CHOOSE units \in DOMAIN GlslOps : GlslOps[units] = token.v) [] token.t = "end" -> N("end of file") [] OTHER -> NumToString(token.v)
GlslIntToken(n) == [t |-> "int", v |-> NumFromInt(n), line |-> 0, row |-> 0, isFirst |-> FALSE, isGlued |-> FALSE, hidden |-> {}, isTyped |-> FALSE]
GlslMacro(n) == [params |-> Absent, body |-> <<GlslIntToken(n)>>]
GlslError(st, line, text) == [st EXCEPT !.errors = Append(@, [line |-> line, text |-> text])]
GlslIsOn(st) == \A k \in DOMAIN st.conditions : st.conditions[k].isOn
\* The arguments of a macro from the token after the parenthesis: [args, i] with the place after them, and 0 where they don't end.
GlslArguments(ts, i, depth, args) ==
  LET token == ts[i]
      last == Len(args)
      With == [args EXCEPT ![last] = Append(@, token)]
  IN IF i > Len(ts) THEN [args |-> args, i |-> 0] ELSE IF GlslIs(token, ")") /\ depth = 0 THEN [args |-> args, i |-> i + 1] ELSE IF GlslIs(token, ",") /\ depth = 0 THEN GlslArguments(ts, i + 1, 0, Append(args, <<>>))
     ELSE GlslArguments(ts, i + 1, IF GlslIs(token, "(") THEN depth + 1 ELSE IF GlslIs(token, ")") THEN depth - 1 ELSE depth, With)
\* Replaces the macros in tokens: [out, error], with the token that a wrong use starts at, or Absent.
GlslExpand(ts, i, macros, out) ==
  LET token == ts[i]
      isMacro == IF token.t = "id" THEN token.v \in DOMAIN macros /\ token.v \notin token.hidden ELSE FALSE
      macro == macros[token.v]
      hidden == token.hidden \cup {token.v}
      Made(list) == [k \in DOMAIN list |-> [list[k] EXCEPT !.line = token.line, !.hidden = @ \cup hidden]] \o <<>>
      found == GlslArguments(ts, i + 2, 0, <<<<>>>>)
      args == IF macro.params = <<>> /\ found.args = <<<<>>>> THEN <<>> ELSE found.args
      wrong == [out |-> out, error |-> token]
      given == [k \in DOMAIN args |-> GlslExpand(args[k], 1, macros, <<>>)] \o <<>>
      Body(one) == IF one.t = "id" /\ one.v \in Range(macro.params) THEN given[CHOOSE k \in DOMAIN macro.params : macro.params[k] = one.v].out ELSE <<one>>
  IN IF i > Len(ts) THEN [out |-> out, error |-> Absent]
     ELSE IF GlslIsId(token, N("__LINE__")) THEN GlslExpand(ts, i + 1, macros, Append(out, [GlslIntToken(token.line) EXCEPT !.line = token.line]))
     ELSE IF ~isMacro THEN GlslExpand(ts, i + 1, macros, Append(out, token))
     ELSE IF macro.params = Absent THEN GlslExpand(Made(macro.body) \o SubSeq(ts, i + 1, Len(ts)), 1, macros, out)
     ELSE IF ~GlslIs(GlslAt(ts, i + 1), "(") THEN GlslExpand(ts, i + 1, macros, Append(out, token))
     ELSE IF found.i = 0 THEN wrong ELSE IF Len(args) # Len(macro.params) THEN wrong ELSE IF \E k \in DOMAIN given : given[k].error # Absent THEN wrong
     ELSE GlslExpand(Made(ConcatMap(macro.body, Body)) \o SubSeq(ts, found.i, Len(ts)), 1, macros, out)
\* The value of a condition from i on with operators of at least a level: [v, i], where v is Absent for a name that isn't defined and after a mistake, which makes
\* i zero. What && and || don't need may be undefined.
GlslLevels ==
  [x \in {"||"} |-> 1] @@ [x \in {"&&"} |-> 2] @@ [x \in {"|"} |-> 3] @@ [x \in {"^"} |-> 4] @@ [x \in {"&"} |-> 5] @@ [x \in {"==", "!="} |-> 6] @@ [x \in {"<", ">", "<=", ">="} |-> 7] @@ [x \in {"<<", ">>"} |-> 8] @@ [x \in {"+", "-"} |-> 9]
  @@ [x \in {"*", "/", "%"} |-> 10]
GlslFlag(is) == IF is THEN OneNum ELSE PosZero
GlslJoined(op, a, b) ==
  LET Of(n) == NumFromInt(NumToInt32(n)) IN
  CASE op = "||" -> IF a = Absent THEN Absent ELSE IF ~NumIsZero(a) THEN OneNum ELSE IF b = Absent THEN Absent ELSE GlslFlag(~NumIsZero(b))
    [] op = "&&" -> IF a = Absent THEN Absent ELSE IF NumIsZero(a) THEN PosZero ELSE IF b = Absent THEN Absent ELSE GlslFlag(~NumIsZero(b))
    [] a = Absent \/ b = Absent -> Absent
    [] op = "|" -> NumBitwiseOR(a, b) [] op = "^" -> NumBitwiseXOR(a, b) [] op = "&" -> NumBitwiseAND(a, b)
    [] op = "==" -> GlslFlag(NumEqual(a, b)) [] op = "!=" -> GlslFlag(~NumEqual(a, b)) [] op = "<" -> GlslFlag(NumLess(a, b)) [] op = ">" -> GlslFlag(NumLess(b, a))
    [] op = "<=" -> GlslFlag(~NumLess(b, a)) [] op = ">=" -> GlslFlag(~NumLess(a, b)) [] op = "<<" -> NumLeftShift(a, b) [] op = ">>" -> NumSignedRightShift(a, b)
    [] op = "+" -> Of(NumAdd(a, b)) [] op = "-" -> Of(NumSub(a, b)) [] op = "*" -> Of(NumMul(a, b))
    [] NumIsZero(b) -> Absent
    [] op = "/" -> Of(MathTrunc(NumDiv(a, b))) [] op = "%" -> Of(NumRemainder(a, b))
GlslCondition(ts, i, level) ==
  LET token == GlslAt(ts, i)
      inner == GlslCondition(ts, i + 1, IF GlslIs(token, "(") THEN 1 ELSE 11)
      first == CASE token.t = "int" -> [v |-> NumFromInt(NumToInt32(token.v)), i |-> i + 1]
                 [] token.t = "id" -> [v |-> Absent, i |-> i + 1]
                 [] GlslIs(token, "(") -> IF inner.i = 0 THEN inner ELSE IF GlslIs(GlslAt(ts, inner.i), ")") THEN [inner EXCEPT !.i = @ + 1] ELSE [v |-> Absent, i |-> 0]
                 [] token.t = "op" /\ token.v \in {"+", "-", "~", "!"} ->
                      IF inner.v = Absent THEN inner ELSE [inner EXCEPT !.v = CASE token.v = "+" -> @ [] token.v = "-" -> NumFromInt(NumToInt32(NumUnaryMinus(@))) [] token.v = "~" -> NumBitwiseNOT(@) [] OTHER -> GlslFlag(NumIsZero(@))]
                 [] OTHER -> [v |-> Absent, i |-> 0]
  IN GlslConditionRest(ts, first, level)
GlslConditionRest(ts, first, level) ==
  LET token == GlslAt(ts, first.i)
      power == IF token.t = "op" THEN IF token.v \in DOMAIN GlslLevels THEN GlslLevels[token.v] ELSE 0 ELSE 0
      next == GlslCondition(ts, first.i + 1, power + 1)
  IN IF first.i = 0 THEN first ELSE IF power < level \/ power = 0 THEN first ELSE IF next.i = 0 THEN next ELSE GlslConditionRest(ts, [v |-> GlslJoined(token.v, first.v, next.v), i |-> next.i], level)
\* Puts 0 or 1 for each use of defined.
GlslDefined(ts, i, macros, out) ==
  LET next == GlslAt(ts, i + 1)
      isHeld == GlslIs(next, "(")
      name == IF isHeld THEN GlslAt(ts, i + 2) ELSE next
      isGood == name.t = "id" /\ (isHeld => GlslIs(GlslAt(ts, i + 3), ")"))
      Is(units) == units \in DOMAIN macros \/ units = N("__LINE__")
  IN IF i > Len(ts) THEN out ELSE IF GlslIsId(ts[i], N("defined")) /\ isGood THEN GlslDefined(ts, i + (IF isHeld THEN 4 ELSE 2), macros, Append(out, GlslIntToken(IF Is(name.v) THEN 1 ELSE 0))) ELSE GlslDefined(ts, i + 1, macros, Append(out, ts[i]))
\* The value of the condition of a directive, where a mistake counts as 0: [st, is].
GlslDecided(st, ts, line) ==
  LET expanded == GlslExpand(GlslDefined(ts, 1, st.macros, <<>>), 1, st.macros, <<>>)
      found == GlslCondition(expanded.out, 1, 1)
      isGood == expanded.error = Absent /\ found.i = Len(expanded.out) + 1 /\ found.v # Absent
  IN IF isGood THEN [st |-> st, is |-> ~NumIsZero(found.v)] ELSE [st |-> GlslError(st, line, N("'#if' : the condition isn't an integer expression")), is |-> FALSE]
GlslHasPrefix(units, prefix) == Len(units) >= Len(prefix) /\ SubSeq(units, 1, IntegerMin(Len(units), Len(prefix))) = prefix
\* The names of a macro's parameters from i on: [names, i], and 0 after a mistake.
GlslParameters(ts, i, names) ==
  LET token == GlslAt(ts, i)
      next == GlslAt(ts, i + 1)
  IN IF GlslIs(token, ")") /\ names = <<>> THEN [names |-> names, i |-> i + 1] ELSE IF token.t # "id" THEN [names |-> names, i |-> 0] ELSE IF token.v \in Range(names) THEN [names |-> names, i |-> 0]
     ELSE IF GlslIs(next, ")") THEN [names |-> Append(names, token.v), i |-> i + 2] ELSE IF GlslIs(next, ",") THEN GlslParameters(ts, i + 2, Append(names, token.v)) ELSE [names |-> names, i |-> 0]
GlslFixedMacros == {N("__LINE__"), N("__FILE__"), N("__VERSION__"), N("GL_ES")}
GlslDefine(st, ts, line) ==
  LET name == GlslAt(ts, 1)
      isCall == GlslIs(GlslAt(ts, 2), "(") /\ GlslAt(ts, 2).isGlued
      params == GlslParameters(ts, 3, <<>>)
      macro == [params |-> IF isCall THEN params.names ELSE Absent, body |-> SubSeq(ts, IF isCall THEN params.i ELSE 2, Len(ts))]
      Plain(one) == [params |-> one.params, body |-> [k \in DOMAIN one.body |-> <<one.body[k].t, one.body[k].v>>]]
      isSame == IF name.v \in DOMAIN st.macros THEN (st.macros[name.v].params = Absent) = (macro.params = Absent) /\ Len(st.macros[name.v].body) = Len(macro.body) /\ GlslSameBody(st.macros[name.v], macro) ELSE TRUE
  IN IF name.t # "id" THEN GlslError(st, line, N("'#define' : a macro needs a name")) ELSE IF name.v \in GlslFixedMacros \/ GlslHasPrefix(name.v, N("GL_")) \/ name.v = N("defined") THEN GlslError(st, line, N("'#define' : the name is reserved"))
     ELSE IF st.version = 100 /\ FetchFind(name.v, N("__"), 1) > 0 THEN GlslError(st, line, N("'#define' : the name is reserved"))
     ELSE IF isCall /\ params.i = 0 THEN GlslError(st, line, N("'#define' : the parameters are wrong")) ELSE IF ~isSame THEN GlslError(st, line, N("'#define' : the macro is defined already")) ELSE [st EXCEPT !.macros = (name.v :> macro) @@ @]
GlslSameBody(one, other) == (IF one.params = Absent THEN TRUE ELSE one.params = other.params) /\ \A k \in DOMAIN one.body : one.body[k].t = other.body[k].t /\ GlslText(one.body[k]) = GlslText(other.body[k])
\* known has the names of the extensions that the context lets shaders use.
GlslExtension(st, ts, line, known) ==
  LET name == GlslAt(ts, 1)
      behavior == GlslAt(ts, 3)
      isStrict == behavior.v \in {N("require"), N("enable")}
      isKnown == name.v \in known
      isAll == name.v = N("all")
  IN IF name.t # "id" \/ ~GlslIs(GlslAt(ts, 2), ":") \/ Len(ts) # 3 \/ behavior.t # "id" THEN GlslError(st, line, N("'#extension' : the directive is wrong"))
     ELSE IF behavior.v \notin {N("require"), N("enable"), N("warn"), N("disable")} \/ (isAll /\ isStrict) THEN GlslError(st, line, N("'#extension' : the behavior is wrong"))
     ELSE IF st.isBegun /\ st.version = 300 THEN GlslError(st, line, N("'#extension' : the directive must come before the other tokens"))
     ELSE IF ~isKnown /\ behavior.v = N("require") THEN GlslError(st, line, N("'#extension' : the extension isn't supported")) ELSE IF isKnown THEN [st EXCEPT !.extensions = IF behavior.v = N("disable") THEN @ \ {name.v} ELSE @ \cup {name.v}] ELSE st
GlslDirective(st, ts, line, known) ==
  LET name == GlslAt(ts, 1)
      rest == SubSeq(ts, 2, Len(ts))
      isOn == GlslIsOn(st)
      depth == Len(st.conditions)
      top == st.conditions[depth]
      Open(is) == [isOn |-> is, wasOn |-> is, hasElse |-> FALSE]
      decided == GlslDecided(st, rest, line)
      isNamed == Len(rest) = 1 /\ GlslAt(rest, 1).t = "id"
      isHeld == GlslAt(rest, 1).v \in DOMAIN st.macros
      Push(t, is) == [t EXCEPT !.conditions = Append(@, Open(is))]
      Swap(t, is) == [t EXCEPT !.conditions[depth] = [@ EXCEPT !.isOn = is, !.wasOn = @ \/ is]]
      isOuterOn == \A k \in 1..(depth - 1) : st.conditions[k].isOn
      Wrong(text) == GlslError(st, line, text)
      number == GlslExpand(rest, 1, st.macros, <<>>).out
  IN IF ts = <<>> THEN st
     ELSE CASE name.t # "id" -> Wrong(N("the directive isn't known"))
            [] name.v = N("if") -> IF isOn THEN Push(decided.st, decided.is) ELSE Push(st, FALSE)
            [] name.v \in {N("ifdef"), N("ifndef")} -> IF ~isOn THEN Push(st, FALSE) ELSE IF ~isNamed THEN Push(Wrong(N("'#ifdef' : one name must follow")), FALSE) ELSE Push(st, isHeld = (name.v = N("ifdef")))
            [] name.v = N("elif") ->
                 IF depth = 0 THEN Wrong(N("'#elif' : there is no #if before it")) ELSE IF top.hasElse THEN Wrong(N("'#elif' : it can't follow #else")) ELSE IF top.wasOn \/ ~isOuterOn THEN Swap(st, FALSE) ELSE Swap(decided.st, decided.is)
            [] name.v = N("else") ->
                 IF depth = 0 THEN Wrong(N("'#else' : there is no #if before it")) ELSE IF top.hasElse \/ rest # <<>> THEN Wrong(N("'#else' : it can't be here")) ELSE [Swap(st, ~top.wasOn) EXCEPT !.conditions[depth].hasElse = TRUE]
            [] name.v = N("endif") -> IF depth = 0 \/ rest # <<>> THEN Wrong(N("'#endif' : it can't be here")) ELSE [st EXCEPT !.conditions = SubSeq(@, 1, depth - 1)]
            [] ~isOn -> st
            [] name.v = N("define") -> GlslDefine(st, rest, line)
            [] name.v = N("undef") -> IF ~isNamed THEN Wrong(N("'#undef' : one name must follow")) ELSE IF rest[1].v \in GlslFixedMacros THEN Wrong(N("'#undef' : the macro stays")) ELSE [st EXCEPT !.macros = [one \in DOMAIN @ \ {rest[1].v} |-> @[one]]]
            [] name.v = N("error") -> Wrong(N("'#error' : ") \o ConcatMap(rest, LAMBDA one : GlslText(one) \o N(" ")))
            [] name.v = N("pragma") -> IF [k \in DOMAIN rest |-> rest[k].v] \o <<>> = <<N("STDGL"), N("invariant"), "(", N("all"), ")">> THEN [st EXCEPT !.isSteady = TRUE] ELSE st
            [] name.v = N("extension") -> GlslExtension(st, rest, line, known)
            [] name.v = N("version") -> Wrong(N("'#version' : it must be the first line"))
            [] name.v = N("line") ->
                 IF Len(number) \notin 1..2 \/ \E k \in DOMAIN number : number[k].t # "int" THEN Wrong(N("'#line' : one or two integers must follow")) ELSE [st EXCEPT !.shift = NumToInt(number[1].v) - line - 1 + @]
            [] OTHER -> Wrong(N("the directive isn't known"))
\* Takes the tokens from i on: a directive, or those up to the next one.
GlslPrepare(st, ts, i, known) ==
  LET token == ts[i]
      IsStart(k) == ts[k].isFirst /\ GlslIs(ts[k], "#")
      end == GlslRowEnd(ts, i, token.row)
      next == GlslNextDirective(ts, i)
      Shifted(list) == IF st.shift = 0 THEN list ELSE [k \in DOMAIN list |-> [list[k] EXCEPT !.line = @ + st.shift]] \o <<>>
      expanded == GlslExpand(Shifted(SubSeq(ts, i, next - 1)), 1, st.macros, <<>>)
      after == [st EXCEPT !.out = @ \o expanded.out, !.isBegun = TRUE]
  IN IF i > Len(ts) THEN IF st.conditions = <<>> THEN st ELSE GlslError(st, ts[Len(ts)].line, N("'#if' : there is no #endif after it"))
     ELSE IF IsStart(i) THEN GlslPrepare(GlslDirective(st, Shifted(SubSeq(ts, i + 1, end - 1)), token.line + st.shift, known), ts, end, known)
     ELSE IF ~GlslIsOn(st) THEN GlslPrepare(st, ts, next, known)
     ELSE GlslPrepare(IF expanded.error = Absent THEN after ELSE GlslError(after, expanded.error.line, N("a macro has the wrong arguments")), ts, next, known)
GlslRowEnd(ts, i, row) == IF i > Len(ts) THEN i ELSE IF ts[i].row # row THEN i ELSE GlslRowEnd(ts, i + 1, row)
GlslNextDirective(ts, i) == IF i > Len(ts) THEN i ELSE IF ts[i].isFirst /\ GlslIs(ts[i], "#") THEN i ELSE GlslNextDirective(ts, i + 1)
\* The tokens of a shader: [version, out, errors, extensions, ...]. The version of the
\* context tells whether GLSL ES 3.00 is there.
GlslTokens(source, context, known) ==
  LET text == WebReplaceCrLf(source, 1, <<>>)
      ts == GlslLex(text, 1, 1, 1, TRUE, FALSE, <<>>)
      isGiven == GlslIs(GlslAt(ts, 1), "#") /\ GlslIsId(GlslAt(ts, 2), N("version")) /\ GlslAt(ts, 2).row = GlslAt(ts, 1).row
      end == GlslRowEnd(ts, 1, GlslAt(ts, 1).row)
      number == GlslAt(ts, 3)
      isNew == end = 5 /\ number.t = "int" /\ number.v = NumFromInt(300) /\ GlslIsId(GlslAt(ts, 4), N("es")) /\ number.line = 1 /\ context = 2
      isOld == end = 4 /\ number.t = "int" /\ number.v = NumFromInt(100)
      version == IF isGiven /\ isNew THEN 300 ELSE 100
      fixed == (N("GL_ES") :> GlslMacro(1)) @@ (N("__VERSION__") :> GlslMacro(version)) @@ (N("__FILE__") :> GlslMacro(0)) @@ (N("GL_FRAGMENT_PRECISION_HIGH") :> GlslMacro(1)) @@ [name \in known |-> GlslMacro(1)]
      longest == IF context = 2 THEN 1024 ELSE 256
      start == [macros |-> fixed, conditions |-> <<>>, out |-> <<>>, errors |-> <<>>, version |-> version, shift |-> 0, extensions |-> {}, isBegun |-> FALSE, isSteady |-> FALSE, longest |-> longest]
      long == {k \in DOMAIN ts : ts[k].t = "id" /\ Len(ts[k].v) > longest}
      begun == IF long # {} THEN GlslError(start, ts[CHOOSE k \in long : TRUE].line, N("a name is too long")) ELSE IF isGiven /\ ~isNew /\ ~isOld THEN GlslError(start, number.line, N("'#version' : the version isn't supported")) ELSE start
  IN IF ts = <<>> THEN start ELSE GlslPrepare(begun, ts, IF isGiven THEN end ELSE 1, known)
