\* Local Network Access (https://wicg.github.io/local-network-access/). An address space is 1 for loopback, 2 for local and 3 for public, and a
\* page's csp has the one that its document came from in space.
LanNames == <<SV("loopback"), SV("local"), SV("public")>>
\* The address space of a URL's server where the host knows more than its name says, or Absent.
WebAddressSpace(url) == Absent
LanOfOctets(octets) ==
  LET first == octets[1]
      second == octets[2]
  IN CASE first = 127 \/ octets = <<0, 0, 0, 0>> \/ (first = 198 /\ second \in {18, 19}) -> 1
       [] first \in {0, 10} \/ (first = 100 /\ second \in 64..127) \/ (first = 172 /\ second \in 16..31) \/ <<first, second>> \in {<<169, 254>>, <<192, 168>>} -> 2
       [] OTHER -> 3
LanOfPieces(pieces) ==
  LET first == pieces[1]
      isShort == \A i \in 1..5 : pieces[i] = 0
      isNone == isShort /\ pieces[6] = 0 /\ pieces[7] = 0
  IN CASE isShort /\ pieces[6] = 65535 -> LanOfOctets(<<pieces[7] \div 256, pieces[7] % 256, pieces[8] \div 256, pieces[8] % 256>>)
       [] isNone /\ pieces[8] \in {0, 1} -> 1
       [] first \in 64512..65023 \/ first \in 65152..65279 \/ (first = 8193 /\ pieces[2] = 3512) \/ (first = 16383 /\ pieces[2] < 4096) -> 2
       [] OTHER -> 3
\* The address space of an address that a URL has for a host, or Absent.
LanOfAddress(host) ==
  LET parts == WebSplitOn(host, 46) IN
  IF host = <<>> THEN Absent ELSE IF host[1] = 91 THEN LanOfPieces(WebParseIpv6(SubSeq(host, 2, Len(host) - 1)))
  ELSE IF Len(parts) = 4 /\ WebEndsInNumber(host) THEN LanOfOctets([i \in 1..4 |-> WebDecimalValue(parts[i], 1, 0)]) ELSE Absent
LanEnds(host, name) == LET parts == WebSplitOn(host, 46) IN parts[Len(parts)] = name
LanSpace(url) ==
  LET known == WebAddressSpace(url)
      host == WebUrlPart(url.host)
      address == LanOfAddress(host)
  IN CASE url.scheme = N("file") -> 1 [] known # Absent -> known [] address # Absent -> address [] LanEnds(host, N("localhost")) -> 1 [] LanEnds(host, N("local")) -> 2 [] OTHER -> 3
\* The address space that a request says it goes to, or Absent.
LanTarget(q) ==
  LET given == WebFieldOr(q, "space", Absent)
      host == WebUrlPart(q.urls[1].host)
  IN IF given # Absent THEN given ELSE IF ~NetIsHttp(q.urls[1]) THEN Absent ELSE IF LanOfAddress(host) = 2 \/ LanEnds(host, N("local")) THEN 2 ELSE Absent
LanMinds(s, url) == PrimeHas(s, url) \/ (WebPage(s).csp.space # 1 /\ LanSpace(url) < WebPage(s).csp.space)
\* Whether the user or the page keeps a request from a server (the Local Network Access check). The draft leaves workers open, which have the
\* permission of their origin here.
\* Deviation from Local Network Access: a request that says where it goes needs the permission too.
LanIsBarred(s, q, url) ==
  LET space == LanSpace(url)
      target == LanTarget(q)
      client == WebFieldOr(q, "client", s.realmId)
      name == IF space = 1 THEN N("loopback-network") ELSE N("local-network")
      isNear == NetIsSafeOrigin(q.origin) /\ NetIsSame(q.origin, url)
      isLess == space < WebFieldOr(q, "csp", WebPage(s).csp).space /\ q.destination # N("document")
      isAllowed == PermissionAt(s, client, name) = N("granted")
  IN IF ~NetIsHttp(url) \/ WebFieldOr(q, "isAgents", FALSE) \/ isNear THEN FALSE ELSE (target # Absent /\ space # target) \/ (isLess /\ ~isAllowed)

\* A page sees an address space that its request doesn't name as public.
Request_get_targetAddressSpace(s, this) == LET space == WebSlotOr(s, this, "space", Absent) IN Ok(s, LanNames[IF space = Absent THEN 3 ELSE space])
LanGiven(name) == IF name = LanNames[3] THEN Absent ELSE IF name = LanNames[2] THEN 2 ELSE 1
