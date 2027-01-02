\* The URL Standard, https://url.spec.whatwg.org. Strings are sequences of code units.

\* The index of the first unit from i on that is in a set, or the end.
WebFind(units, set, i) ==
  IF i > Len(units) THEN i ELSE IF units[i] \in set THEN i ELSE WebFind(units, set, i + 1)
WebAsciiDigits == 48..57
WebAsciiAlpha == 65..90 \cup 97..122
WebHexDigits == 48..57 \cup 65..70 \cup 97..102
WebAll(units, set) == \A i \in DOMAIN units : units[i] \in set
WebFrom(units, i) == SubSeq(units, i, Len(units))
WebSplitOn(units, separator) ==
  LET end == WebFind(units, {separator}, 1) IN
  IF end > Len(units) THEN <<units>> ELSE <<SubSeq(units, 1, end - 1)>> \o WebSplitOn(WebFrom(units, end + 1), separator)

\* UTF-8 (Encoding §8.1.1). A decoded octet that can't continue a code point gives U+FFFD, and
\* starts the next one.
WebUtf8Encode(units) ==
  IF \A i \in DOMAIN units : units[i] < 128 THEN units
  ELSE ConcatMap(WebCodePoints(units), UTF8Encode)
\* A text's code points, each found from the units next to it, since adding them one at a time copies a long text for each.
WebCodePoints(units) ==
  LET IsTaken(i) == IF i > 1 /\ units[i] \in 56320..57343 THEN units[i - 1] \in 55296..56319 ELSE FALSE
  IN IF \A i \in DOMAIN units : units[i] \notin 55296..56319 THEN units ELSE FoldLeftSeq([i \in DOMAIN units |-> IF IsTaken(i) THEN <<>> ELSE <<CodePointAt(units, i - 1).cp>>])
WebUtf8Need(byte) ==
  CASE byte \in 194..223 -> 1 [] byte \in 224..239 -> 2 [] byte \in 240..244 -> 3 [] OTHER -> 0
WebUtf8Range(byte) ==
  CASE byte = 224 -> 160..191 [] byte = 237 -> 128..159 [] byte = 240 -> 144..191 [] byte = 244 -> 128..143 [] OTHER -> 128..191
\* How many octets continue the code point that starts at i, up to the number it needs.
WebUtf8Taken(bytes, i, count, need) ==
  IF count = need \/ i + count + 1 > Len(bytes) THEN count
  ELSE IF bytes[i + count + 1] \notin (IF count = 0 THEN WebUtf8Range(bytes[i]) ELSE 128..191) THEN count
  ELSE WebUtf8Taken(bytes, i, count + 1, need)
\* The place of the last octet up to i that continues none, or 0 where there is none from least on.
WebUtf8Lead(bytes, i, least) == IF i < least THEN 0 ELSE IF bytes[i] \in 128..191 THEN WebUtf8Lead(bytes, i - 1, least) ELSE i
\* The units of the code point that starts at i, which are none for an octet that continues one.
WebUtf8At(bytes, i) ==
  LET need == WebUtf8Need(bytes[i])
      lead == WebUtf8Lead(bytes, i - 1, IF i > 3 THEN i - 3 ELSE 1)
      isTaken == IF bytes[i] \notin 128..191 \/ lead = 0 THEN FALSE ELSE WebUtf8Taken(bytes, lead, 0, WebUtf8Need(bytes[lead])) >= i - lead
  IN CASE bytes[i] < 128 -> <<bytes[i]>>
       [] isTaken -> <<>>
       [] need = 0 \/ WebUtf8Taken(bytes, i, 0, need) < need -> <<65533>>
       [] OTHER -> UTF16EncodeCodePoint(UTF8Decode(bytes[i], SubSeq(bytes, i + 1, i + need)))
WebUtf8Decode(bytes) ==
  IF \A i \in DOMAIN bytes : bytes[i] < 128 THEN bytes ELSE FoldLeftSeq([i \in DOMAIN bytes |-> WebUtf8At(bytes, i)])

\* Percent-encoding (§1.3), whose sets all have each code point above U+007E.
WebControlSet == 0..31
WebFragmentSet == WebControlSet \cup Range(N(" \"<>`"))
WebQuerySet == WebControlSet \cup Range(N(" \"#<>"))
WebSpecialQuerySet == WebQuerySet \cup Range(N("'"))
WebPathSet == WebQuerySet \cup Range(N("?^`{}"))
WebUserinfoSet == WebPathSet \cup Range(N("/:;=@[\\]|"))
WebComponentSet == WebUserinfoSet \cup Range(N("$%&+,"))
WebFormSet == WebComponentSet \cup Range(N("!'()~"))
WebPercentEncode(units, set) ==
  IF \A i \in DOMAIN units : units[i] < 127 /\ units[i] \notin set THEN units
  ELSE WebEscapeOctets(WebUtf8Encode(units), set)
WebEscapeOctets(bytes, set) ==
  LET Escape1(byte) == IF byte > 126 \/ byte \in set THEN <<37, HexDigit(byte \div 16), HexDigit(byte % 16)>> ELSE <<byte>>
  IN ConcatMap(bytes, Escape1)
WebPercentDecodeFrom(bytes, i, decoded) ==
  LET end == WebFind(bytes, {37}, i) IN
  IF end > Len(bytes) THEN decoded \o WebFrom(bytes, i)
  ELSE LET byte == ParseHexOctet(bytes, end + 1) IN
       IF byte < 0 THEN WebPercentDecodeFrom(bytes, end + 1, decoded \o SubSeq(bytes, i, end))
       ELSE WebPercentDecodeFrom(bytes, end + 3, decoded \o SubSeq(bytes, i, end - 1) \o <<byte>>)
WebPercentDecode(units) ==
  IF WebFind(units, {37}, 1) > Len(units) THEN WebUtf8Encode(units) ELSE WebPercentDecodeFrom(WebUtf8Encode(units), 1, <<>>)

\* Hosts (§3), which a URL keeps as they serialize. A host that doesn't parse is Absent.
WebForbiddenHost == {0, 9, 10, 13, 32} \cup Range(N("#/:<>?@[\\]^|"))
WebForbiddenDomain == WebForbiddenHost \cup WebControlSet \cup {37, 127}
WebParseHost(units, isOpaque) ==
  IF units # <<>> /\ units[1] = 91 THEN
    IF units[Len(units)] # 93 THEN Absent
    ELSE LET address == WebParseIpv6(SubSeq(units, 2, Len(units) - 1)) IN
         IF address = Absent THEN Absent ELSE <<91>> \o WebWriteIpv6(address) \o <<93>>
  ELSE IF isOpaque THEN IF \E i \in DOMAIN units : units[i] \in WebForbiddenHost THEN Absent ELSE WebPercentEncode(units, WebControlSet)
  ELSE LET domain == WebDomainToAscii(WebUtf8Decode(WebPercentDecode(units))) IN
       IF domain = Absent THEN Absent ELSE IF WebEndsInNumber(domain) THEN WebParseIpv4(domain) ELSE domain
WebDomainToAscii(domain) ==
  LET result == IF WebIsAscii(domain) THEN WebLower(domain) ELSE WebIdnaToAscii(domain) IN
  IF result = Absent \/ result = <<>> THEN Absent ELSE IF \E i \in DOMAIN result : result[i] \in WebForbiddenDomain THEN Absent ELSE result

\* IPv4 addresses, whose numbers are four octets, as TLC's integers are smaller, or Absent where a
\* number is greater.
WebDomainParts(domain) ==
  LET parts == WebSplitOn(domain, 46) IN IF Len(parts) > 1 /\ parts[Len(parts)] = <<>> THEN SubSeq(parts, 1, Len(parts) - 1) ELSE parts
WebEndsInNumber(domain) ==
  LET parts == WebDomainParts(domain)
      last == parts[Len(parts)]
  IN last # <<>> /\ (WebAll(last, WebAsciiDigits) \/ WebIpv4Digits(last).isValid)
WebIpv4Digits(part) ==
  LET isHex == Len(part) >= 2 /\ part[1] = 48 /\ part[2] \in {88, 120}
      isOctal == ~isHex /\ Len(part) >= 2 /\ part[1] = 48
      radix == IF isHex THEN 16 ELSE IF isOctal THEN 8 ELSE 10
      digits == IF isHex THEN WebFrom(part, 3) ELSE IF isOctal THEN WebFrom(part, 2) ELSE part
  IN [isValid |-> part # <<>> /\ \A i \in DOMAIN digits : NumDigitValue(digits[i]) < radix, radix |-> radix, digits |-> digits]
WebIpv4Number(digits, radix, i, octets) ==
  IF i > Len(digits) \/ octets = Absent THEN octets
  ELSE LET low == octets[4] * radix + NumDigitValue(digits[i])
           third == octets[3] * radix + low \div 256
           second == octets[2] * radix + third \div 256
           first == octets[1] * radix + second \div 256
       IN WebIpv4Number(digits, radix, i + 1, IF first > 255 THEN Absent ELSE <<first, second % 256, third % 256, low % 256>>)
WebParseIpv4(domain) ==
  LET parts == [i \in DOMAIN WebDomainParts(domain) |-> WebIpv4Digits(WebDomainParts(domain)[i])]
      count == Len(parts)
  IN IF count > 4 \/ \E i \in DOMAIN parts : ~parts[i].isValid THEN Absent
     ELSE LET numbers == [i \in DOMAIN parts |-> WebIpv4Number(parts[i].digits, parts[i].radix, 1, <<0, 0, 0, 0>>)] IN
          IF \E i \in DOMAIN numbers : numbers[i] = Absent \/ \E j \in 1..(IF i = count THEN count - 1 ELSE 3) : numbers[i][j] # 0
          THEN Absent
          ELSE LET octets == [i \in 1..4 |-> IF i < count THEN numbers[i][4] ELSE numbers[count][i]]
               IN JoinUnits([i \in 1..4 |-> WebWriteInteger(octets[i])], <<46>>)
WebWriteInteger(n) == NumToString(NumFromInt(n))

\* IPv6 addresses, as eight pieces.
WebParseIpv6(units) ==
  IF units # <<>> /\ units[1] = 58 THEN
    IF Len(units) < 2 \/ units[2] # 58 THEN Absent ELSE WebIpv6Pieces(units, 3, <<>>, 0)
  ELSE WebIpv6Pieces(units, 1, <<>>, -1)
\* The pieces from i on, after those so far, of which the first few come before a compression, or
\* -1 where there is none.
WebIpv6Pieces(units, i, pieces, compress) ==
  LET count == Len(pieces) + (IF compress >= 0 THEN 1 ELSE 0) IN
  IF i > Len(units) THEN
    IF compress >= 0 THEN SubSeq(pieces, 1, compress) \o Repeat(0, 8 - Len(pieces)) \o WebFrom(pieces, compress + 1)
    ELSE IF Len(pieces) = 8 THEN pieces ELSE Absent
  ELSE IF count = 8 THEN Absent
  ELSE IF units[i] = 58 THEN IF compress >= 0 THEN Absent ELSE WebIpv6Pieces(units, i + 1, pieces, Len(pieces))
  ELSE LET end == CHOOSE e \in i..(i + 4) : /\ \A j \in i..(e - 1) : j <= Len(units) /\ units[j] \in WebHexDigits
                                            /\ e = i + 4 \/ e > Len(units) \/ units[e] \notin WebHexDigits
           piece == WebHexValue(SubSeq(units, i, end - 1), 1, 0)
       IN CASE end > Len(units) -> WebIpv6Pieces(units, end, Append(pieces, piece), compress)
            [] units[end] = 46 ->
                 LET octets == IF end = i \/ count > 6 THEN Absent ELSE WebIpv6Octets(WebSplitOn(WebFrom(units, i), 46)) IN
                 IF octets = Absent THEN Absent
                 ELSE WebIpv6Pieces(units, Len(units) + 1, pieces \o <<octets[1] * 256 + octets[2], octets[3] * 256 + octets[4]>>, compress)
            [] units[end] = 58 /\ end < Len(units) -> WebIpv6Pieces(units, end + 1, Append(pieces, piece), compress)
            [] OTHER -> Absent
WebHexValue(digits, i, value) == IF i > Len(digits) THEN value ELSE WebHexValue(digits, i + 1, value * 16 + NumDigitValue(digits[i]))
WebDecimalValue(digits, i, value) == IF i > Len(digits) THEN value ELSE WebDecimalValue(digits, i + 1, value * 10 + digits[i] - 48)
WebIpv6Octets(parts) ==
  IF Len(parts) # 4 \/ \E i \in DOMAIN parts : \/ Len(parts[i]) \notin 1..3 \/ ~WebAll(parts[i], WebAsciiDigits)
                                               \/ (Len(parts[i]) > 1 /\ parts[i][1] = 48) \/ WebDecimalValue(parts[i], 1, 0) > 255
  THEN Absent ELSE [i \in 1..4 |-> WebDecimalValue(parts[i], 1, 0)]
\* The first of the longest runs of two or more zero pieces, which the serialization compresses.
WebIpv6Run(pieces, i) == IF i > 8 THEN 0 ELSE IF pieces[i] # 0 THEN 0 ELSE 1 + WebIpv6Run(pieces, i + 1)
WebWriteIpv6(pieces) ==
  LET runs == [i \in 1..8 |-> WebIpv6Run(pieces, i)]
      longest == CHOOSE i \in 1..8 : \A j \in 1..8 : runs[j] < runs[i] \/ (runs[j] = runs[i] /\ i <= j)
      Write(low, high) == JoinUnits([i \in 1..(high - low + 1) |-> WebWriteHex(pieces[low + i - 1])], <<58>>)
  IN IF runs[longest] < 2 THEN Write(1, 8)
     ELSE (IF longest = 1 THEN <<>> ELSE Write(1, longest - 1)) \o <<58, 58>> \o
          (IF longest + runs[longest] > 8 THEN <<>> ELSE Write(longest + runs[longest], 8))
WebWriteHex(n) == IF n < 16 THEN <<HexDigits[n + 1]>> ELSE WebWriteHex(n \div 16) \o <<HexDigits[(n % 16) + 1]>>

\* URL records (§4.1). A host, port, query or fragment that is null is Empty, and a port is its
\* digits. An opaque path is a string, and another a sequence of segments.
WebNoUrl ==
  [scheme |-> <<>>, username |-> <<>>, password |-> <<>>, host |-> Empty, port |-> Empty, path |-> <<>>, isOpaque |-> FALSE,
   query |-> Empty, fragment |-> Empty]
WebSpecialSchemes == {N("ftp"), N("file"), N("http"), N("https"), N("ws"), N("wss")}
WebIsSpecial(url) == url.scheme \in WebSpecialSchemes
WebDefaultPort(scheme) ==
  CASE scheme \in {N("http"), N("ws")} -> N("80") [] scheme \in {N("https"), N("wss")} -> N("443") [] scheme = N("ftp") -> N("21")
    [] OTHER -> <<>>
WebHasCredentials(url) == url.username # <<>> \/ url.password # <<>>
WebHasNoPort(url) == url.host = Empty \/ url.host = <<>> \/ url.scheme = N("file")
WebIsDriveLetter(units) == Len(units) = 2 /\ units[1] \in WebAsciiAlpha /\ units[2] \in {58, 124}
WebStartsWithDriveLetter(units, i) ==
  /\ i + 1 <= Len(units) /\ WebIsDriveLetter(SubSeq(units, i, i + 1))
  /\ i + 1 = Len(units) \/ units[i + 2] \in {47, 92, 63, 35}
WebShorten(url) ==
  IF url.path = <<>> \/ (url.scheme = N("file") /\ Len(url.path) = 1 /\ WebIsDriveLetter(url.path[1]) /\ url.path[1][2] = 58) THEN url
  ELSE [url EXCEPT !.path = SubSeq(@, 1, Len(@) - 1)]

\* The basic URL parser (§4.4). Each state of its machine is an operator that takes the parse p, the
\* URL and the index of the unit to read, and gives [ok, url]. A parse that fails keeps what it has
\* set, which the setters of a URL show.
WebUrlUnit(p, i) == IF i > Len(p.units) THEN -1 ELSE p.units[i]
WebUrlDone(url) == [ok |-> TRUE, url |-> url]
WebUrlFail(url) == [ok |-> FALSE, url |-> url]
WebUrlTrim(units) ==
  LET kept == {i \in DOMAIN units : units[i] > 32} IN
  IF kept = {} THEN <<>>
  ELSE SubSeq(units, CHOOSE i \in kept : \A j \in kept : i <= j, CHOOSE i \in kept : \A j \in kept : i >= j)
WebUrlStrip(units) == LET IsKept(unit) == unit \notin {9, 10, 13} IN IF WebFind(units, {9, 10, 13}, 1) > Len(units) THEN units ELSE SelectSeq(units, IsKept)
\* Parses with a base, which is Empty where there is none.
WebParseUrl(units, base) ==
  LET text == WebUrlStrip(IF units # <<>> /\ (units[1] <= 32 \/ units[Len(units)] <= 32) THEN WebUrlTrim(units) ELSE units)
  IN WebSchemeStart([units |-> text, base |-> base, override |-> "none"], WebNoUrl)
\* Parses into a URL from a state that overrides the first.
WebReparseUrl(units, url, override) ==
  LET p == [units |-> WebUrlStrip(units), base |-> Empty, override |-> override] IN
  CASE override = "scheme" -> WebSchemeStart(p, url)
    [] override \in {"host", "hostname"} -> WebHostState(p, url, 1)
    [] override = "port" -> WebPortState(p, url, 1)
    [] override = "path" -> WebPathStart(p, url, 1)
    [] override = "query" -> WebQueryState(p, url, 1)
    [] override = "fragment" -> WebFragmentState(p, url, 1)
WebUrlIsOverridden(p) == p.override # "none"
WebUrlEnds(p, url) ==
  {47} \cup (IF WebUrlIsOverridden(p) /\ p.override = "path" THEN {} ELSE {63, 35}) \cup (IF WebIsSpecial(url) THEN {92} ELSE {})
WebSchemeEnd(units, i) ==
  IF i > Len(units) THEN i
  ELSE IF units[i] \in WebAsciiAlpha \/ units[i] \in WebAsciiDigits \/ units[i] \in {43, 45, 46} THEN WebSchemeEnd(units, i + 1) ELSE i
WebSchemeStart(p, url) ==
  LET end == IF WebUrlUnit(p, 1) \in WebAsciiAlpha THEN WebSchemeEnd(p.units, 2) ELSE 0
      scheme == WebLower(SubSeq(p.units, 1, end - 1))
      isKept == \/ WebIsSpecial(url) # (scheme \in WebSpecialSchemes)
                \/ (scheme = N("file") /\ (WebHasCredentials(url) \/ url.port # Empty))
                \/ (url.scheme = N("file") /\ url.host = <<>>)
      next == [url EXCEPT !.scheme = scheme]
  IN CASE end = 0 \/ WebUrlUnit(p, end) # 58 -> IF WebUrlIsOverridden(p) THEN WebUrlFail(url) ELSE WebNoScheme(p, url)
       [] WebUrlIsOverridden(p) ->
            WebUrlDone(IF isKept THEN url ELSE IF next.port = WebDefaultPort(scheme) THEN [next EXCEPT !.port = Empty] ELSE next)
       [] scheme = N("file") -> WebFileState(p, next, end + 1)
       [] WebIsSpecial(next) ->
            IF p.base # Empty /\ p.base.scheme = scheme /\ ~(WebUrlUnit(p, end + 1) = 47 /\ WebUrlUnit(p, end + 2) = 47)
            THEN WebRelativeState(p, next, end + 1)
            ELSE WebAuthorityState(p, next, WebSlashesEnd(p.units, end + 1))
       [] WebUrlUnit(p, end + 1) = 47 ->
            IF WebUrlUnit(p, end + 2) = 47 THEN WebAuthorityState(p, next, end + 3) ELSE WebPathState(p, next, end + 2)
       [] OTHER -> WebOpaqueState(p, [next EXCEPT !.path = <<>>, !.isOpaque = TRUE], end + 1)
WebSlashesEnd(units, i) == IF i <= Len(units) /\ units[i] \in {47, 92} THEN WebSlashesEnd(units, i + 1) ELSE i
WebNoScheme(p, url) ==
  CASE p.base = Empty -> WebUrlFail(url)
    [] p.base.isOpaque ->
         IF WebUrlUnit(p, 1) # 35 THEN WebUrlFail(url) ELSE WebFragmentState(p, [p.base EXCEPT !.fragment = <<>>], 2)
    [] p.base.scheme = N("file") -> WebFileState(p, url, 1)
    [] OTHER -> WebRelativeState(p, url, 1)
WebRelativeState(p, url, i) ==
  LET c == WebUrlUnit(p, i)
      next == [url EXCEPT !.scheme = p.base.scheme]
      IsSlash(unit) == unit = 47 \/ (WebIsSpecial(next) /\ unit = 92)
      based == [next EXCEPT !.username = p.base.username, !.password = p.base.password, !.host = p.base.host, !.port = p.base.port]
      whole == [based EXCEPT !.path = p.base.path, !.query = p.base.query]
  IN CASE IsSlash(c) /\ IsSlash(WebUrlUnit(p, i + 1)) ->
            WebAuthorityState(p, next, IF WebIsSpecial(next) THEN WebSlashesEnd(p.units, i + 2) ELSE i + 2)
       [] IsSlash(c) -> WebPathState(p, based, i + 1)
       [] c = 63 -> WebQueryState(p, [whole EXCEPT !.query = <<>>], i + 1)
       [] c = 35 -> WebFragmentState(p, [whole EXCEPT !.fragment = <<>>], i + 1)
       [] c = -1 -> WebUrlDone(whole)
       [] OTHER -> WebPathState(p, WebShorten([whole EXCEPT !.query = Empty]), i)
\* A path or authority state's path keeps its first slash as the start of its first segment.
WebAuthorityState(p, url, i) ==
  LET end == WebFind(p.units, WebUrlEnds(p, url), i)
      signs == {j \in i..(end - 1) : p.units[j] = 64}
      sign == CHOOSE j \in signs : \A k \in signs : j >= k
      userinfo == SubSeq(p.units, i, sign - 1)
      colon == WebFind(userinfo, {58}, 1)
  IN IF signs = {} THEN WebHostState(p, url, i)
     ELSE IF sign + 1 = end THEN WebUrlFail(url)
     ELSE WebHostState(p, [url EXCEPT !.username = WebPercentEncode(SubSeq(userinfo, 1, colon - 1), WebUserinfoSet),
                                      !.password = WebPercentEncode(WebFrom(userinfo, colon + 1), WebUserinfoSet)], sign + 1)
WebHostEnd(units, ends, i, isInside) ==
  CASE i > Len(units) -> i
    [] units[i] \in ends \/ (units[i] = 58 /\ ~isInside) -> i
    [] OTHER -> WebHostEnd(units, ends, i + 1, units[i] = 91 \/ (isInside /\ units[i] # 93))
WebHostState(p, url, i) ==
  LET end == WebHostEnd(p.units, WebUrlEnds(p, url), i, FALSE)
      buffer == SubSeq(p.units, i, end - 1)
      isPort == WebUrlUnit(p, end) = 58
      host == WebParseHost(buffer, ~WebIsSpecial(url))
      next == [url EXCEPT !.host = host]
  IN CASE WebUrlIsOverridden(p) /\ url.scheme = N("file") -> WebFileHostState(p, url, i)
       [] isPort /\ (buffer = <<>> \/ p.override = "hostname") -> WebUrlFail(url)
       [] ~isPort /\ buffer = <<>> /\ (WebIsSpecial(url) \/ (WebUrlIsOverridden(p) /\ (WebHasCredentials(url) \/ url.port # Empty))) ->
            WebUrlFail(url)
       [] host = Absent -> WebUrlFail(url)
       [] isPort -> WebPortState(p, next, end + 1)
       [] WebUrlIsOverridden(p) -> WebUrlDone(next)
       [] OTHER -> WebPathStart(p, next, end)
WebDigitsEnd(units, i) == IF i <= Len(units) /\ units[i] \in WebAsciiDigits THEN WebDigitsEnd(units, i + 1) ELSE i
WebZeroesEnd(units, i, end) == IF i < end - 1 /\ units[i] = 48 THEN WebZeroesEnd(units, i + 1, end) ELSE i
WebPortState(p, url, i) ==
  LET end == WebDigitsEnd(p.units, i)
      port == SubSeq(p.units, WebZeroesEnd(p.units, i, end), end - 1)
      isTooBig == Len(port) > 5 \/ WebDecimalValue(port, 1, 0) > 65535
      next == [url EXCEPT !.port = IF port = WebDefaultPort(url.scheme) THEN Empty ELSE port]
  IN IF end <= Len(p.units) /\ p.units[end] \notin WebUrlEnds(p, url) /\ ~WebUrlIsOverridden(p) THEN WebUrlFail(url)
     ELSE IF end = i THEN IF WebUrlIsOverridden(p) THEN WebUrlFail(url) ELSE WebPathStart(p, url, end)
     ELSE IF isTooBig THEN WebUrlFail(url)
     ELSE IF WebUrlIsOverridden(p) THEN WebUrlDone(next) ELSE WebPathStart(p, next, end)
WebIsFileBase(p) == p.base # Empty /\ p.base.scheme = N("file")
WebFileState(p, url, i) ==
  LET c == WebUrlUnit(p, i)
      next == [url EXCEPT !.scheme = N("file"), !.host = <<>>]
      based == [next EXCEPT !.host = p.base.host, !.path = p.base.path, !.query = p.base.query]
  IN CASE c \in {47, 92} -> WebFileSlashState(p, next, i + 1)
       [] ~WebIsFileBase(p) -> WebPathState(p, next, i)
       [] c = 63 -> WebQueryState(p, [based EXCEPT !.query = <<>>], i + 1)
       [] c = 35 -> WebFragmentState(p, [based EXCEPT !.fragment = <<>>], i + 1)
       [] c = -1 -> WebUrlDone(based)
       [] WebStartsWithDriveLetter(p.units, i) -> WebPathState(p, [based EXCEPT !.query = Empty, !.path = <<>>], i)
       [] OTHER -> WebPathState(p, WebShorten([based EXCEPT !.query = Empty]), i)
WebFileSlashState(p, url, i) ==
  LET drive == IF p.base.path # <<>> THEN p.base.path[1] ELSE <<>>
      hosted == [url EXCEPT !.host = p.base.host]
  IN CASE WebUrlUnit(p, i) \in {47, 92} -> WebFileHostState(p, url, i + 1)
       [] ~WebIsFileBase(p) -> WebPathState(p, url, i)
       [] ~WebStartsWithDriveLetter(p.units, i) /\ WebIsDriveLetter(drive) /\ drive[2] = 58 ->
            WebPathState(p, [hosted EXCEPT !.path = Append(@, drive)], i)
       [] OTHER -> WebPathState(p, hosted, i)
WebFileHostState(p, url, i) ==
  LET end == WebFind(p.units, {47, 92, 63, 35}, i)
      buffer == SubSeq(p.units, i, end - 1)
      host == IF buffer = <<>> THEN <<>> ELSE WebParseHost(buffer, ~WebIsSpecial(url))
      next == [url EXCEPT !.host = IF host = N("localhost") THEN <<>> ELSE host]
  IN CASE ~WebUrlIsOverridden(p) /\ WebIsDriveLetter(buffer) -> WebPathState(p, url, i)
       [] host = Absent -> WebUrlFail(url)
       [] WebUrlIsOverridden(p) -> WebUrlDone(next)
       [] OTHER -> WebPathStart(p, next, end)
WebPathStart(p, url, i) ==
  LET c == WebUrlUnit(p, i) IN
  CASE WebIsSpecial(url) -> WebPathState(p, url, IF c \in {47, 92} THEN i + 1 ELSE i)
    [] ~WebUrlIsOverridden(p) /\ c = 63 -> WebQueryState(p, [url EXCEPT !.query = <<>>], i + 1)
    [] ~WebUrlIsOverridden(p) /\ c = 35 -> WebFragmentState(p, [url EXCEPT !.fragment = <<>>], i + 1)
    [] c # -1 -> WebPathState(p, url, IF c = 47 THEN i + 1 ELSE i)
    [] WebUrlIsOverridden(p) /\ url.host = Empty -> WebUrlDone([url EXCEPT !.path = Append(@, <<>>)])
    [] OTHER -> WebUrlDone(url)
WebSingleDots == {N("."), N("%2e")}
WebDoubleDots == {N(".."), N(".%2e"), N("%2e."), N("%2e%2e")}
WebPathState(p, url, i) ==
  LET end == WebFind(p.units, WebUrlEnds(p, url), i)
      c == WebUrlUnit(p, end)
      isSlash == c = 47 \/ (WebIsSpecial(url) /\ c = 92)
      segment == WebPercentEncode(SubSeq(p.units, i, end - 1), WebPathSet)
      dots == IF Len(segment) > 6 THEN <<>> ELSE WebLower(segment)
      drive == IF url.scheme = N("file") /\ url.path = <<>> /\ WebIsDriveLetter(segment) THEN <<segment[1], 58>> ELSE segment
      Add(to, added) == [to EXCEPT !.path = Append(@, added)]
      next == CASE dots \in WebDoubleDots -> IF isSlash THEN WebShorten(url) ELSE Add(WebShorten(url), <<>>)
                [] dots \in WebSingleDots -> IF isSlash THEN url ELSE Add(url, <<>>)
                [] OTHER -> Add(url, drive)
  IN CASE isSlash -> WebPathState(p, next, end + 1)
       [] c = 63 -> WebQueryState(p, [next EXCEPT !.query = <<>>], end + 1)
       [] c = 35 -> WebFragmentState(p, [next EXCEPT !.fragment = <<>>], end + 1)
       [] OTHER -> WebUrlDone(next)
WebOpaqueState(p, url, i) ==
  LET end == WebFind(p.units, {63, 35}, i)
      text == SubSeq(p.units, i, end - 1)
      isSpaced == end <= Len(p.units) /\ text # <<>> /\ text[Len(text)] = 32
      path == WebPercentEncode(IF isSpaced THEN SubSeq(text, 1, Len(text) - 1) ELSE text, WebControlSet) \o (IF isSpaced THEN N("%20") ELSE <<>>)
      next == [url EXCEPT !.path = path]
  IN CASE WebUrlUnit(p, end) = 63 -> WebQueryState(p, [next EXCEPT !.query = <<>>], end + 1)
       [] WebUrlUnit(p, end) = 35 -> WebFragmentState(p, [next EXCEPT !.fragment = <<>>], end + 1)
       [] OTHER -> WebUrlDone(next)
WebQueryState(p, url, i) ==
  LET end == IF WebUrlIsOverridden(p) THEN Len(p.units) + 1 ELSE WebFind(p.units, {35}, i)
      query == WebPercentEncode(SubSeq(p.units, i, end - 1), IF WebIsSpecial(url) THEN WebSpecialQuerySet ELSE WebQuerySet)
      next == [url EXCEPT !.query = @ \o query]
  IN IF end > Len(p.units) THEN WebUrlDone(next) ELSE WebFragmentState(p, [next EXCEPT !.fragment = <<>>], end + 1)
WebFragmentState(p, url, i) ==
  WebUrlDone([url EXCEPT !.fragment = @ \o WebPercentEncode(WebFrom(p.units, i), WebFragmentSet)])

\* Serializing (§4.5), and the origin (§4.7), which is <<>> where it's opaque.
WebWritePath(url) == IF url.isOpaque THEN url.path ELSE LET Slashed(segment) == <<47>> \o segment IN ConcatMap(url.path, Slashed)
WebWriteHost(url) == IF url.host = Empty THEN <<>> ELSE IF url.port = Empty THEN url.host ELSE url.host \o <<58>> \o url.port
WebWriteUrlWithout(url) ==
  url.scheme \o <<58>> \o
  (IF url.host = Empty THEN IF ~url.isOpaque /\ Len(url.path) > 1 /\ url.path[1] = <<>> THEN N("/.") ELSE <<>>
   ELSE N("//") \o (IF ~WebHasCredentials(url) THEN <<>>
                    ELSE url.username \o (IF url.password = <<>> THEN <<>> ELSE <<58>> \o url.password) \o <<64>>) \o WebWriteHost(url)) \o
  WebWritePath(url) \o (IF url.query = Empty THEN <<>> ELSE <<63>> \o url.query)
WebWriteUrl(url) == WebWriteUrlWithout(url) \o (IF url.fragment = Empty THEN <<>> ELSE <<35>> \o url.fragment)
WebUrlOrigin(url) ==
  CASE url.scheme = N("blob") ->
         LET inner == WebParseUrl(WebWritePath(url), Empty) IN
         IF inner.ok /\ inner.url.scheme \in {N("http"), N("https")} THEN WebUrlOrigin(inner.url) ELSE <<>>
    [] WebIsSpecial(url) /\ url.scheme # N("file") -> url.scheme \o N("://") \o WebWriteHost(url)
    [] OTHER -> <<>>
WebWriteOrigin(url) == LET origin == WebUrlOrigin(url) IN IF origin = <<>> THEN N("null") ELSE origin

\* application/x-www-form-urlencoded (§5), as a sequence of <<name, value>> pairs.
WebFormDecode(units) ==
  LET spaced == [i \in DOMAIN units |-> IF units[i] = 43 THEN 32 ELSE units[i]] IN WebUtf8Decode(WebPercentDecode(spaced))
WebParseForm(units) ==
  LET HasText(part) == part # <<>>
      parts == SelectSeq(WebSplitOn(units, 38), HasText)
      Pair(part) == LET end == WebFind(part, {61}, 1) IN <<WebFormDecode(SubSeq(part, 1, end - 1)), WebFormDecode(WebFrom(part, end + 1))>>
  IN [i \in DOMAIN parts |-> Pair(parts[i])]
WebFormEncode(units, charset) ==
  LET encoded == IF charset = "UTF-8" THEN WebPercentEncode(units, WebFormSet \ {32}) ELSE WebEscapeOctets(EncodingHtml(charset, units), WebFormSet \ {32}) IN [i \in DOMAIN encoded |-> IF encoded[i] = 32 THEN 43 ELSE encoded[i]]
WebWriteForm(pairs) == WebWriteFormAs(pairs, "UTF-8")
WebWriteFormAs(pairs, charset) ==
  JoinUnits([i \in DOMAIN pairs |-> WebFormEncode(pairs[i][1], charset) \o <<61>> \o WebFormEncode(pairs[i][2], charset)], <<38>>)

\* The URL class (§6.1).
WebApiParseUrl(a) ==
  LET base == IF a[2] = Absent THEN Empty ELSE WebParseUrl(a[2].value, Empty) IN
  IF a[2] = Absent THEN WebParseUrl(a[1].value, Empty)
  ELSE IF ~base.ok THEN base ELSE WebParseUrl(a[1].value, base.url)
WebQueryPairs(url) == IF url.query = Empty THEN <<>> ELSE WebParseForm(url.query)
WebInitUrl(s, this, url) ==
  LET params == WebAlloc(s, "URLSearchParams", [pairs |-> WebQueryPairs(url), owner |-> this])
  IN SetSlots(params.s, this, [url |-> url, params |-> params.v])
URL_new(s, this, a) ==
  LET parsed == WebApiParseUrl(a) IN IF ~parsed.ok THEN ThrowTypeError(s) ELSE Ok(WebInitUrl(s, this, parsed.url), this)
URL_parse(s, this, a) ==
  LET parsed == WebApiParseUrl(a) IN
  IF ~parsed.ok THEN Ok(s, Null) ELSE LET made == WebAlloc(s, "URL", <<>>) IN Ok(WebInitUrl(made.s, made.v, parsed.url), made.v)
URL_canParse(s, this, a) == Ok(s, Bool(WebApiParseUrl(a).ok))
WebUrlOf(s, this) == O(s, this).slots.url
WebWritePrefixed(prefix, units) == IF units = Empty \/ units = <<>> THEN <<>> ELSE <<prefix>> \o units
WebDropPrefix(units, prefix) == IF units # <<>> /\ units[1] = prefix THEN Tail(units) ELSE units
URL_get_href(s, this) == Ok(s, Str(WebWriteUrl(WebUrlOf(s, this))))
URL_toJSON(s, this, a) == URL_get_href(s, this)
URL_get_origin(s, this) == Ok(s, Str(WebWriteOrigin(WebUrlOf(s, this))))
URL_get_protocol(s, this) == Ok(s, Str(WebUrlOf(s, this).scheme \o <<58>>))
URL_get_username(s, this) == Ok(s, Str(WebUrlOf(s, this).username))
URL_get_password(s, this) == Ok(s, Str(WebUrlOf(s, this).password))
URL_get_host(s, this) == Ok(s, Str(WebWriteHost(WebUrlOf(s, this))))
URL_get_hostname(s, this) == Ok(s, Str(WebUrlPart(WebUrlOf(s, this).host)))
URL_get_port(s, this) == Ok(s, Str(WebUrlPart(WebUrlOf(s, this).port)))
URL_get_pathname(s, this) == Ok(s, Str(WebWritePath(WebUrlOf(s, this))))
URL_get_search(s, this) == Ok(s, Str(WebWritePrefixed(63, WebUrlOf(s, this).query)))
URL_get_searchParams(s, this) == Ok(s, O(s, this).slots.params)
URL_get_hash(s, this) == Ok(s, Str(WebWritePrefixed(35, WebUrlOf(s, this).fragment)))
WebUrlPart(units) == IF units = Empty THEN <<>> ELSE units

\* What each setter makes of a URL, which hyperlinks and a page's location share.
WebSetUrlPart(url, part, units) ==
  CASE part = "protocol" -> WebReparseUrl(units \o <<58>>, url, "scheme").url
    [] part = "username" -> IF WebHasNoPort(url) THEN url ELSE [url EXCEPT !.username = WebPercentEncode(units, WebUserinfoSet)]
    [] part = "password" -> IF WebHasNoPort(url) THEN url ELSE [url EXCEPT !.password = WebPercentEncode(units, WebUserinfoSet)]
    [] part \in {"host", "hostname"} -> IF url.isOpaque THEN url ELSE WebReparseUrl(units, url, part).url
    [] part = "port" ->
         IF WebHasNoPort(url) THEN url ELSE IF units = <<>> THEN [url EXCEPT !.port = Empty] ELSE WebReparseUrl(units, url, "port").url
    [] part = "pathname" -> IF url.isOpaque THEN url ELSE WebReparseUrl(units, [url EXCEPT !.path = <<>>], "path").url
    [] part = "search" ->
         IF units = <<>> THEN [url EXCEPT !.query = Empty]
         ELSE WebReparseUrl(WebDropPrefix(units, 63), [url EXCEPT !.query = <<>>], "query").url
    [] part = "hash" ->
         IF units = <<>> THEN [url EXCEPT !.fragment = Empty]
         ELSE WebReparseUrl(WebDropPrefix(units, 35), [url EXCEPT !.fragment = <<>>], "fragment").url
WebSetUrlSlot(s, this, part, v) == Ok(SetSlots(s, this, [url |-> WebSetUrlPart(WebUrlOf(s, this), part, v.value)]), Undefined)
URL_set_href(s, this, v) ==
  LET parsed == WebParseUrl(v.value, Empty) IN
  IF ~parsed.ok THEN ThrowTypeError(s)
  ELSE Ok(SetSlots(SetSlots(s, this, [url |-> parsed.url]), O(s, this).slots.params, [pairs |-> WebQueryPairs(parsed.url)]), Undefined)
URL_set_protocol(s, this, v) == WebSetUrlSlot(s, this, "protocol", v)
URL_set_username(s, this, v) == WebSetUrlSlot(s, this, "username", v)
URL_set_password(s, this, v) == WebSetUrlSlot(s, this, "password", v)
URL_set_host(s, this, v) == WebSetUrlSlot(s, this, "host", v)
URL_set_hostname(s, this, v) == WebSetUrlSlot(s, this, "hostname", v)
URL_set_port(s, this, v) == WebSetUrlSlot(s, this, "port", v)
URL_set_pathname(s, this, v) == WebSetUrlSlot(s, this, "pathname", v)
URL_set_hash(s, this, v) == WebSetUrlSlot(s, this, "hash", v)
URL_set_search(s, this, v) ==
  LET url == WebSetUrlPart(WebUrlOf(s, this), "search", v.value)
  IN Ok(SetSlots(SetSlots(s, this, [url |-> url]), O(s, this).slots.params, [pairs |-> WebQueryPairs(url)]), Undefined)

\* The URLSearchParams class (§6.2).
WebPairsOf(s, this) == O(s, this).slots.pairs
WebSetPairs(s, this, pairs) ==
  LET owner == O(s, this).slots.owner
      s1 == SetSlots(s, this, [pairs |-> pairs])
      query == WebWriteForm(pairs)
  IN IF owner = Null THEN s1 ELSE SetSlots(s1, owner, [url |-> [WebUrlOf(s1, owner) EXCEPT !.query = IF query = <<>> THEN Empty ELSE query]])
URLSearchParams_new(s, this, a) ==
  LET init == a[1] IN
  IF init.type = "string" THEN Ok(SetSlots(s, this, [pairs |-> WebParseForm(WebDropPrefix(init.value, 63)), owner |-> Null]), this)
  ELSE IF \E i \in DOMAIN init.items : Len(init.items[i]) # 2 THEN ThrowTypeError(s)
  ELSE Ok(SetSlots(s, this, [pairs |-> [i \in DOMAIN init.items |-> <<init.items[i][1].value, init.items[i][2].value>>], owner |-> Null]), this)
URLSearchParams_pairs(s, this) == LET pairs == WebPairsOf(s, this) IN [i \in DOMAIN pairs |-> <<Str(pairs[i][1]), Str(pairs[i][2])>>]
URLSearchParams_toString(s, this, a) == Ok(s, Str(WebWriteForm(WebPairsOf(s, this))))
URLSearchParams_get_size(s, this) == Ok(s, IntV(Len(WebPairsOf(s, this))))
URLSearchParams_append(s, this, a) == Ok(WebSetPairs(s, this, Append(WebPairsOf(s, this), <<a[1].value, a[2].value>>)), Undefined)
URLSearchParams_delete(s, this, a) ==
  LET IsKept(pair) == pair[1] # a[1].value \/ (a[2] # Absent /\ a[2].value # pair[2])
  IN Ok(WebSetPairs(s, this, SelectSeq(WebPairsOf(s, this), IsKept)), Undefined)
WebNamedPairs(s, this, name) == LET IsNamed(pair) == pair[1] = name IN SelectSeq(WebPairsOf(s, this), IsNamed)
URLSearchParams_get(s, this, a) ==
  LET found == WebNamedPairs(s, this, a[1].value) IN Ok(s, IF found = <<>> THEN Null ELSE Str(found[1][2]))
URLSearchParams_getAll(s, this, a) ==
  LET found == WebNamedPairs(s, this, a[1].value) IN CreateArrayFromList(s, [i \in DOMAIN found |-> Str(found[i][2])])
URLSearchParams_has(s, this, a) ==
  LET found == WebNamedPairs(s, this, a[1].value) IN Ok(s, Bool(\E i \in DOMAIN found : a[2] = Absent \/ found[i][2] = a[2].value))
URLSearchParams_set(s, this, a) ==
  LET pairs == WebPairsOf(s, this)
      named == {i \in DOMAIN pairs : pairs[i][1] = a[1].value}
      first == CHOOSE i \in named : \A j \in named : i <= j
      Kept(i) == IF i = first THEN <<<<a[1].value, a[2].value>>>> ELSE IF i \in named THEN <<>> ELSE <<pairs[i]>>
  IN Ok(WebSetPairs(s, this, IF named = {} THEN Append(pairs, <<a[1].value, a[2].value>>)
                             ELSE FoldLeftSeq([i \in DOMAIN pairs |-> Kept(i)])), Undefined)
\* A stable sort by the names' code units.
WebMergePairs(left, right, merged) ==
  CASE left = <<>> -> merged \o right
    [] right = <<>> -> merged \o left
    [] CodeUnitLess(right[1][1], left[1][1]) -> WebMergePairs(left, Tail(right), Append(merged, right[1]))
    [] OTHER -> WebMergePairs(Tail(left), right, Append(merged, left[1]))
WebSortPairs(pairs) ==
  IF Len(pairs) < 2 THEN pairs
  ELSE LET half == Len(pairs) \div 2 IN WebMergePairs(WebSortPairs(SubSeq(pairs, 1, half)), WebSortPairs(WebFrom(pairs, half + 1)), <<>>)
URLSearchParams_sort(s, this, a) == Ok(WebSetPairs(s, this, WebSortPairs(WebPairsOf(s, this))), Undefined)
