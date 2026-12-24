\* Whether a chain of certificates can be trusted, as OpenSSL decides it (x509_vfy.c) with Node.js's callback, which goes on after every
\* error, so that the last one is the result. A chain is a list of links [certificate, marks, key, isOwn, isRoot]: isOwn where a
\* certificate names itself as its issuer, isRoot where its key could have made its signature too.
TlsLinkOf(der) ==
  LET certificate == NodeReadCertificate(der)
      marks == NodeCertificateMarks(certificate)
      key == NodeCertifiedKey(certificate)
      row == NodeSignatureRow(certificate.inner)
      isOwn == NodeNameCore(certificate.subject) = NodeNameCore(certificate.issuer)
      isKnown == IF key = Empty \/ row = Absent THEN FALSE ELSE NodeSignatureFits(row, key)
      isNamed == IF marks.issuer = Empty THEN TRUE ELSE NodeIsAuthority(certificate, marks.issuer)
  IN [certificate |-> certificate, marks |-> marks, key |-> key, isOwn |-> isOwn, isRoot |-> isOwn /\ isKnown /\ isNamed]
TlsLinks(ders) == [i \in DOMAIN ders |-> TlsLinkOf(ders[i])] @@ <<>>
\* -1 before the time of an item, 0 where it can't be read, and 1 at that time or after it.
TlsIsPast(item, now) == LET read == NodeReadTime(item) IN IF read = Empty THEN 0 ELSE IF NumLess(NumMul(NumFromInt(now), NumFromInt(1000)), read.time) THEN -1 ELSE 1
TlsTimeFaults(certificate, now) ==
  LET first == TlsIsPast(certificate.times[1], now)
      last == TlsIsPast(certificate.times[2], now)
  IN (IF first = 0 THEN <<13>> ELSE IF first < 0 THEN <<9>> ELSE <<>>) \o (IF last = 0 THEN <<14>> ELSE IF last > 0 THEN <<10>> ELSE <<>>)
\* The best issuer of a link in a list: the first that is valid now, or else the one that is valid the longest.
TlsBestIssuer(links, link, now) ==
  LET good == SelectSeq(links, LAMBDA other : NodeIsLikelyIssuer(other.certificate, link.certificate))
      current == SelectSeq(good, LAMBDA other : TlsTimeFaults(other.certificate, now) = <<>>)
      End(other) == LET read == NodeReadTime(other.certificate.times[2]) IN IF read = Empty THEN NaN ELSE read.time
      Longer(best, other) == IF NumLess(End(best), End(other)) THEN other ELSE best
  IN IF good = <<>> THEN Absent ELSE IF current # <<>> THEN current[1] ELSE WebFold(Longer, good[1], Tail(good))

\* A chain is built from what the peer sent and what is trusted. The state is [chain, sent, count, status], where count is the number of
\* links that came from the peer. status is "more", "trusted", "untrusted" or "failed".
TlsChainLimit == 101
TlsChainTrust(state, trusted, isPartial) ==
  LET size == Len(state.chain)
      isRooted == \E i \in (state.count + 1)..size : state.chain[i].isRoot /\ ~state.chain[i].marks.isDamaged
      isListed == \E i \in DOMAIN trusted : trusted[i].certificate.der = state.chain[1].certificate.der
  IN IF isRooted \/ (state.count < size /\ isPartial) THEN [state EXCEPT !.status = "trusted"] ELSE IF state.count = size /\ isPartial /\ isListed THEN [state EXCEPT !.status = "trusted", !.count = 0]
     ELSE state
TlsChainGrow(state, trusted, isPartial, usesSent, now) ==
  LET size == Len(state.chain)
      last == state.chain[size]
      issuer == IF size > TlsChainLimit THEN Absent ELSE TlsBestIssuer(trusted, last, now)
      isLast == IF issuer = Absent THEN FALSE ELSE IF last.isRoot THEN issuer.certificate.der = last.certificate.der ELSE TRUE
      grown == TlsChainTrust(IF last.isRoot THEN [state EXCEPT !.count = size - 1] ELSE [state EXCEPT !.chain = Append(@, issuer)], trusted, isPartial)
      Fresh(other) == (last.isOwn /\ size = 1) \/ (\A i \in 1..size : state.chain[i].certificate.der # other.certificate.der)
      next == IF last.isRoot \/ size > TlsChainLimit THEN Absent ELSE TlsBestIssuer(SelectSeq(state.sent, Fresh), last, now)
      rest == SelectSeq(state.sent, LAMBDA other : other.certificate.der # next.certificate.der)
  IN IF issuer # Absent /\ last.marks.isDamaged THEN [state EXCEPT !.status = "failed"]
     ELSE IF isLast THEN (IF grown.status = "trusted" \/ last.isRoot \/ issuer.isRoot THEN grown ELSE TlsChainGrow(grown, trusted, isPartial, FALSE, now))
     ELSE IF ~usesSent THEN state ELSE IF next = Absent THEN state
     ELSE TlsChainGrow([state EXCEPT !.chain = Append(@, next), !.count = @ + 1, !.sent = rest], trusted, isPartial, TRUE, now)
TlsChainBuild(first, sent, trusted, isPartial, now) ==
  LET done == TlsChainGrow([chain |-> <<first>>, sent |-> sent, count |-> 1, status |-> "untrusted"], trusted, isPartial, TRUE, now)
  IN IF done.status = "untrusted" /\ Len(done.chain) <= TlsChainLimit /\ done.count = Len(done.chain) THEN TlsChainTrust(done, trusted, isPartial) ELSE done

\* What each certificate says that it may be used for (v3_purp.c).
TlsOidMaker == DigestHexOctets(N("6086480186f8420101"))
TlsMakerHas(certificate, bits) ==
  LET body == NodeExtensionItem(certificate, TlsOidMaker, 3) IN IF body \in {Absent, Empty} THEN Absent ELSE IF Len(body) < 2 THEN FALSE ELSE BitwiseInt("and", body[2], bits) # 0
\* 0 for a certificate that may not issue others, 1 for one that may, and more for one that doesn't say so.
TlsChainAuthority(link) ==
  LET hasLimits == NodeExtensionItem(link.certificate, <<85, 29, 19>>, 48) \notin {Absent, Empty}
      isFirst == link.certificate.version.number = <<>>
  IN IF ~NodeUsageHas(link.marks, 4) THEN 0 ELSE IF hasLimits THEN (IF link.marks.isAuthority THEN 1 ELSE 0) ELSE IF isFirst /\ link.isRoot THEN 3 ELSE IF link.marks.usage # Absent THEN 4
     ELSE IF TlsMakerHas(link.certificate, 7) = TRUE THEN 5 ELSE 0
TlsChainServes(link, isServer, isIssuer) ==
  LET purposes == NodePurposes(link.certificate)
      Oid(last) == DigestHexOctets(N("2b060105050703")) \o <<last>>
      asked == IF isServer THEN {Oid(1), DigestHexOctets(N("2b0601040182370a0303")), DigestHexOctets(N("6086480186f8420401"))} ELSE {Oid(2)}
      authority == TlsChainAuthority(link)
      UsageHas(bits) == \E bit \in bits : NodeUsageHas(link.marks, bit)
  IN IF link.marks.isDamaged THEN TRUE ELSE IF (IF purposes = Absent THEN FALSE ELSE \A i \in DOMAIN purposes : purposes[i] \notin asked) THEN FALSE
     ELSE IF isIssuer THEN authority # 0 /\ (authority # 5 \/ TlsMakerHas(link.certificate, 4) = TRUE)
     ELSE TlsMakerHas(link.certificate, IF isServer THEN 64 ELSE 128) # FALSE /\ UsageHas(IF isServer THEN {128, 32, 8} ELSE {128, 8})
TlsKnownExtensions ==
  {<<85, 29, last>> : last \in {15, 17, 19, 30, 31, 32, 33, 36, 37, 54}} \cup {DigestHexOctets(N("2b06010505070107")), DigestHexOctets(N("2b06010505070108")), DigestHexOctets(N("2b0601050507300105")), NodeOidProxy, TlsOidMaker}
TlsChainDepth(link) ==
  LET limits == NodeExtensionItem(link.certificate, <<85, 29, 19>>, 48)
      items == IF limits \in {Absent, Empty} THEN <<>> ELSE DerItems(limits)
  IN IF items \in {<<>>, Empty} THEN Absent ELSE IF items[Len(items)].tag = 2 THEN BigFrom(items[Len(items)].body) ELSE Absent
TlsExtensionFaults(chain, isServer) ==
  LET size == Len(chain)
      Below(i) == Len(SelectSeq(SubSeq(chain, 2, i - 1), LAMBDA link : ~link.isOwn))
      Faults(i) ==
        LET link == chain[i]
            extensions == link.certificate.extensions
            authority == TlsChainAuthority(link)
            depth == TlsChainDepth(link)
            isStrange == \E j \in DOMAIN extensions : extensions[j].isCritical /\ extensions[j].oid \notin TlsKnownExtensions
            isOdd == i > 1 /\ ((IF link.marks.isDamaged THEN 0 ELSE authority) = 0 \/ (i < size /\ authority # 1))
            isExplicit == IF link.key = Empty \/ size = 1 THEN FALSE ELSE IF link.key.name = "EC" THEN link.key.isExplicit ELSE FALSE
            isDeep == IF i < 3 \/ depth = Absent THEN FALSE ELSE BNCompare(BNFromInt(Below(i)), depth) > 0
        IN IF NodeExtension(link.certificate, NodeOidProxy) # Absent THEN NodeStop(N("tls_wrap"), "a proxy certificate")
           ELSE (IF isStrange THEN <<34>> ELSE <<>>) \o (IF isOdd THEN <<79>> ELSE <<>>) \o (IF size > 1 /\ link.key = Empty THEN <<1>> ELSE IF isExplicit THEN <<94>> ELSE <<>>)
                \o (IF TlsChainServes(link, isServer, i > 1) THEN <<>> ELSE <<26>>) \o (IF isDeep THEN <<25>> ELSE <<>>)
  IN ConcatMap([i \in 1..size |-> i], Faults)

\* The strength of keys and signatures.
TlsKeyIsWeak(link, level) == IF level = 0 THEN FALSE ELSE IF link.key = Empty THEN TRUE ELSE NodeKeyStrength(link.key) < NodeLevelBits(level)
TlsSignatureStrength(link) ==
  LET row == NodeSignatureRow(link.certificate.algorithm)
      items == DerItems(link.certificate.algorithm)
      salted == NodeReadPss(IF Len(items) = 2 THEN items[2] ELSE Absent)
      Strength(digest) == IF digest = "SHA-1" THEN 63 ELSE IF digest = "MD5" THEN 39 ELSE 4 * NodeDigestSizes[digest][2]
  IN IF row = Absent THEN -1 ELSE IF row[2] # Absent THEN Strength(row[2]) ELSE IF row[3] = "RSA-PSS" THEN (IF salted \in {Absent, NodeLostPss} THEN -1 ELSE Strength(salted.hash))
     ELSE IF row[3] = "Ed25519" THEN 128 ELSE IF row[3] = "Ed448" THEN 224 ELSE IF link.key = Empty THEN -1 ELSE NodeKeyStrength(link.key)
TlsStrengthFaults(chain, level) ==
  LET Faults(i) == (IF i > 1 /\ TlsKeyIsWeak(chain[i], level) THEN <<67>> ELSE <<>>) \o (IF i < Len(chain) /\ TlsSignatureStrength(chain[i]) < NodeLevelBits(level) THEN <<68>> ELSE <<>>)
  IN IF level = 0 THEN <<>> ELSE ConcatMap([i \in DOMAIN chain |-> i], Faults)

\* Lists of revoked certificates. All of the lists of a certificate's issuer are looked at, and the best one that could be about it is used.
TlsReasonBits == 32895
TlsBitsOf(item) == LET body == item.body IN (IF Len(body) > 1 THEN body[2] ELSE 0) + (IF Len(body) > 2 THEN 256 * body[3] ELSE 0)
\* A part of a list's scope or of a certificate's points: its name, reasons and issuer.
TlsPart(items, tags) == LET found == SelectSeq(items, LAMBDA item : item.tag \in tags) IN IF found = <<>> THEN Absent ELSE found[1]
TlsPointName(item) == IF item = Absent THEN Absent ELSE LET names == DerItems(item.body) IN IF names[1].tag = 161 THEN NodeStop(N("tls_wrap"), "a distribution point with a relative name") ELSE DerItems(names[1].body)
TlsRevocations(der) ==
  LET list == NodeReadRevoked(der)
      Extension(last) == NodeExtension(list, <<85, 29, last>>)
      scope == IF Extension(28) = Absent THEN <<>> ELSE DerItems(Extension(28)[1].body)
      IsOn(tag) == LET part == TlsPart(scope, {tag}) IN IF part = Absent THEN FALSE ELSE part.body # <<0>>
      isStrange == \E i \in DOMAIN list.extensions : list.extensions[i].isCritical /\ list.extensions[i].oid \notin {<<85, 29, 28>>, <<85, 29, 35>>, <<85, 29, 27>>}
      hasStrangeRow == \E i \in DOMAIN list.rows : \E j \in DOMAIN list.rows[i].more :
                         LET extension == NodeReadExtension(list.rows[i].more[j]) IN IF extension = Empty THEN FALSE ELSE extension.isCritical /\ extension.oid # <<85, 29, 29>>
      isOdd == Len(SelectSeq(<<129, 130, 133>>, IsOn)) > 1 \/ (Extension(28) # Absent /\ \A i \in DOMAIN scope : scope[i].body = <<0>>)
  IN [list |-> list, isUsable |-> ~isOdd /\ Extension(27) = Absent /\ ~IsOn(132) /\ TlsPart(scope, {131}) = Absent, isStrange |-> isStrange \/ hasStrangeRow,
      isUsers |-> IsOn(129), isAuthorities |-> IsOn(130), isAttributes |-> IsOn(133), name |-> TlsPointName(TlsPart(scope, {160})), issuer |-> IF Extension(35) = Absent THEN Absent ELSE Extension(35)[1].body]
\* The reasons that a list covers for a certificate, or Absent where it isn't about it.
TlsRevocationReasons(revocations, link) ==
  LET points == NodeExtensionItem(link.certificate, <<85, 29, 31>>, 48)
      IsNamed(items) == IF items = Absent THEN TRUE ELSE \E i \in DOMAIN items : IF items[i].tag # 164 THEN FALSE ELSE NodeNameCore(NodeReadGeneral(items[i]).parts) = NodeNameCore(revocations.list.issuer)
      Fits(point) ==
        LET parts == DerItems(point.body)
            name == TlsPointName(TlsPart(parts, {160}))
            issuer == TlsPart(parts, {162})
        IN IsNamed(IF issuer = Absent THEN Absent ELSE DerItems(issuer.body)) /\ (IF name = Absent \/ revocations.name = Absent THEN TRUE ELSE \E i \in DOMAIN name : name[i] \in Range(revocations.name))
      good == IF points \in {Absent, Empty} THEN <<>> ELSE SelectSeq(DerItems(points), Fits)
      reasons == TlsPart(DerItems(good[1].body), {129})
  IN IF revocations.isAttributes \/ (IF link.marks.isAuthority THEN revocations.isUsers ELSE revocations.isAuthorities) THEN Absent
     ELSE IF good # <<>> THEN (IF reasons = Absent THEN TlsReasonBits ELSE BitwiseInt("and", TlsBitsOf(reasons), TlsReasonBits)) ELSE IF revocations.name = Absent THEN TlsReasonBits ELSE Absent
TlsRevocationTime(list, now) ==
  LET since == TlsIsPast(list.since, now)
      until == IF list.until = Absent THEN -1 ELSE TlsIsPast(list.until, now)
  IN (IF since = 0 THEN <<15>> ELSE IF since < 0 THEN <<11>> ELSE <<>>) \o (IF until = 0 THEN <<16>> ELSE IF until > 0 THEN <<12>> ELSE <<>>)
TlsRevocationSigned(list, key) ==
  IF key = Empty THEN FALSE ELSE NodeIsCertified([algorithm |-> list.algorithm, inner |-> list.inner, tbs |-> list.tbs, signature |-> list.signature], key)
\* The faults of one certificate, whose issuer is next in the chain.
TlsRevokedFaults(chain, at, lists, now, seen) ==
  LET link == chain[at]
      issuer == chain[IF at < Len(chain) THEN at + 1 ELSE at]
      Mark(revocations) == BitwiseInt("or", TlsRevocationReasons(revocations, link), seen)
      Score(revocations) == (IF revocations.isStrange THEN 0 ELSE 4) + (IF TlsRevocationReasons(revocations, link) = Absent THEN 0 ELSE 2) + (IF TlsRevocationTime(revocations.list, now) = <<>> THEN 1 ELSE 0)
      Fits(revocations) ==
        /\ NodeNameCore(revocations.list.issuer) = NodeNameCore(link.certificate.issuer)
        /\ revocations.isUsable
        /\ NodeIsAuthority(issuer.certificate, revocations.issuer)
        /\ (IF TlsRevocationReasons(revocations, link) = Absent THEN TRUE ELSE Mark(revocations) # seen)
      good == SelectSeq(lists, Fits)
      IsNewer(one, other) == LET first == NodeReadTime(one.list.since) second == NodeReadTime(other.list.since) IN IF first = Empty \/ second = Empty THEN FALSE ELSE NumLess(second.time, first.time)
      Better(best, other) == IF Score(other) > Score(best) \/ (Score(other) = Score(best) /\ IsNewer(other, best)) THEN other ELSE best
      best == WebFold(Better, good[1], Tail(good))
      isAbout == TlsRevocationReasons(best, link) # Absent
      rows == SelectSeq(best.list.rows, LAMBDA row : row.serial = link.certificate.serial)
      Reason(row) == LET found == SelectSeq([i \in DOMAIN row.more |-> NodeReadExtension(row.more[i])] @@ <<>>, LAMBDA extension : extension.oid = <<85, 29, 21>>) IN IF found = <<>> THEN 0 ELSE DerItems(found[1].value)[1].body[1]
      faults == (IF NodeUsageHas(issuer.marks, 2) THEN <<>> ELSE <<35>>) \o (IF isAbout THEN <<>> ELSE <<44>>) \o TlsRevocationTime(best.list, now)
                \o (IF issuer.key = Empty THEN <<6>> ELSE IF TlsRevocationSigned(best.list, issuer.key) THEN <<>> ELSE <<8>>) \o (IF best.isStrange THEN <<36>> ELSE <<>>)
                \o (IF rows = <<>> THEN <<>> ELSE IF Reason(rows[1]) = 8 THEN <<>> ELSE <<23>>)
      next == IF isAbout THEN Mark(best) ELSE seen
  IN IF link.isRoot \/ seen = TlsReasonBits THEN <<>> ELSE IF good = <<>> THEN <<3>> ELSE IF next = seen THEN Append(faults, 3) ELSE faults \o TlsRevokedFaults(chain, at, lists, now, next)

\* The signatures and times, from the last certificate to the first.
TlsSignatureFaults(chain, isPartial, now) ==
  LET size == Len(chain)
      isWhole == isPartial \/ NodeIsLikelyIssuer(chain[size].certificate, chain[size].certificate)
      Faults(i) ==
        LET issuer == chain[i + 1]
            isSigned == IF issuer.key = Empty THEN FALSE ELSE NodeIsCertified(chain[i].certificate, issuer.key)
        IN (IF i = size THEN <<>> ELSE (IF NodeUsageHas(issuer.marks, 4) THEN <<>> ELSE <<32>>) \o (IF issuer.key = Empty THEN <<6>> ELSE IF isSigned THEN <<>> ELSE <<7>>)) \o TlsTimeFaults(chain[i].certificate, now)
      from == IF isWhole \/ size = 1 THEN size ELSE size - 1
  IN (IF isWhole \/ size > 1 THEN <<>> ELSE <<21>>) \o ConcatMap(Reverse([i \in 1..from |-> i]), Faults)

\* The names that an authority limits its certificates to (v3_ncons.c). 0 is a name that fits, 47 one that doesn't.
TlsNameEnds(units, last) == IF Len(units) < Len(last) THEN FALSE ELSE WebLower(WebFrom(units, Len(units) - Len(last) + 1)) = WebLower(last)
TlsLastAt(units) == LET found == SelectSeq([i \in DOMAIN units |-> i] @@ <<>>, LAMBDA i : units[i] = 64) IN IF found = <<>> THEN 0 ELSE found[Len(found)]
TlsNamePart(units) ==
  LET labels == WebSplitOn(units, 46)
      Shown(label) == IF FetchStarts(label, N("xn--")) THEN WebUtf8Encode(WebPunycodeDecode(WebFrom(label, 5))) ELSE label
  IN JoinUnits([i \in DOMAIN labels |-> Shown(labels[i])], <<46>>)
TlsHostIn(name, base) == IF base = <<>> THEN FALSE ELSE IF base[1] = 46 THEN Len(name) > Len(base) /\ TlsNameEnds(name, base) ELSE WebLower(name) = WebLower(base)
TlsMailIn(mail, base) ==
  LET place == TlsLastAt(mail)
      from == TlsLastAt(base)
      box == SubSeq(mail, 1, place - 1)
      host == WebFrom(mail, place + 1)
  IN IF place = 0 THEN 53 ELSE IF from = 0 /\ FetchStarts(base, <<46>>) THEN (IF TlsHostIn(mail, base) THEN 0 ELSE 47)
     ELSE IF from > 1 /\ from # place THEN 47 ELSE IF from > 1 /\ 0 \in Range(SubSeq(base, 1, from - 1) \o box) THEN 53 ELSE IF from > 1 /\ SubSeq(base, 1, from - 1) # box THEN 47
     ELSE IF WebLower(WebFrom(base, from + 1)) = WebLower(host) THEN 0 ELSE 47
\* The host of an address as OSSL_parse_url reads it, or Absent.
TlsHostOf(units) ==
  LET size == WebFirstOf(units, {58}, 1) - 1
      hasScheme == IF size = 0 \/ ~FetchStarts(WebFrom(units, size + 1), N("://")) THEN FALSE ELSE units[1] \in (65..90 \cup 97..122) /\ \A i \in 1..size : units[i] \in (48..57 \cup 65..90 \cup 97..122 \cup {43, 45, 46})
      rest == WebFrom(units, size + 4)
      whole == SubSeq(rest, 1, WebFirstOf(rest, {47, 63, 35}, 1) - 1)
      user == WebFirstOf(whole, {64}, 1)
      host == IF user > Len(whole) THEN whole ELSE WebFrom(whole, user + 1)
      end == IF FetchStarts(host, <<91>>) THEN WebFirstOf(host, {93}, 1) + 1 ELSE WebFirstOf(host, {58}, 1)
      port == WebFrom(host, end + 1)
      isPort == IF end > Len(host) THEN TRUE ELSE host[end] = 58 /\ port # <<>> /\ (\A i \in DOMAIN port : port[i] \in 48..57) /\ (IF Len(port) > 5 THEN FALSE ELSE BNCompare(BigFrom(<<255, 255>>), WebFold(LAMBDA sum, unit : BNAdd(BNMulSmall(sum, 10), BNFromInt(unit - 48)), <<>>, port)) >= 0)
  IN IF ~hasScheme \/ end > Len(host) + 1 \/ ~isPort THEN Absent ELSE SubSeq(host, 1, end - 1)
TlsNameFits(kind, name, base) ==
  LET core == NodeNameCore(name.parts)
      limit == NodeNameCore(base.parts)
      isLong == Len(core) > Len(limit)
      isPrefix == Len(core) >= Len(limit) /\ SubSeq(core, 1, Len(limit)) = limit /\ (IF isLong /\ limit # <<>> THEN ~core[Len(limit) + 1][1] ELSE TRUE)
      size == Len(name.body)
      host == TlsHostOf(name.body)
      mail == name.parts[2]
      place == TlsLastAt(mail.body)
      part == TlsNamePart(base.body)
      InMask(i) == BitwiseInt("and", name.body[i], base.body[size + i]) = BitwiseInt("and", base.body[i], base.body[size + i])
  IN CASE name.tag = 160 /\ kind = 129 -> (IF 0 \in Range(base.body) \/ mail.tag # 12 \/ place = 0 THEN 53 ELSE IF FetchStarts(part, <<46>>) THEN (IF TlsHostIn(mail.body, part) THEN 0 ELSE 47) ELSE IF WebLower(WebFrom(mail.body, place + 1)) = WebLower(part) THEN 0 ELSE 47)
       [] name.tag = 164 -> (IF isPrefix THEN 0 ELSE 47)
       [] name.tag = 130 -> (IF base.body = <<>> THEN 0 ELSE IF ~TlsNameEnds(name.body, base.body) THEN 47 ELSE IF size > Len(base.body) /\ base.body[1] # 46 /\ name.body[size - Len(base.body)] # 46 THEN 47 ELSE 0)
       [] name.tag = 129 -> TlsMailIn(name.body, base.body)
       [] name.tag = 134 -> (IF host = Absent THEN 53 ELSE IF TlsHostIn(host, base.body) \/ (host = <<>> /\ base.body = <<>>) THEN 0 ELSE 47)
       [] name.tag = 135 -> (IF size \notin {4, 16} \/ Len(base.body) \notin {8, 32} THEN 53 ELSE IF Len(base.body) # 2 * size THEN 47 ELSE IF \A i \in 1..size : InMask(i) THEN 0 ELSE 47)
       [] OTHER -> 51
\* One name against the limits [allowed, refused], each a list of [base, isPlain].
TlsNameFault(name, limits) ==
  LET kind == IF name.tag # 160 THEN name.tag ELSE IF name.parts[1].body = NodeOtherNames[1][1] THEN 129 ELSE 160
      IsMeant(limit) == limit.base.tag = kind /\ (kind # 160 \/ (IF limit.base.tag = 160 THEN name.parts[1].body = limit.base.parts[1].body ELSE FALSE))
      Allow(got, limit) ==
        IF got \notin {0, 47, -1} THEN got ELSE IF ~limit.isPlain THEN 49 ELSE IF got = 0 THEN 0 ELSE TlsNameFits(kind, name, limit.base)
      Refuse(got, limit) ==
        IF got # 0 THEN got ELSE IF ~limit.isPlain THEN 49 ELSE LET did == TlsNameFits(kind, name, limit.base) IN IF did = 0 THEN 48 ELSE IF did = 47 THEN 0 ELSE did
      allowed == WebFold(Allow, -1, SelectSeq(limits.allowed, IsMeant))
  IN IF allowed > 0 THEN allowed ELSE WebFold(Refuse, 0, SelectSeq(limits.refused, IsMeant))
TlsNameLimits(link) ==
  LET body == NodeExtensionItem(link.certificate, <<85, 29, 30>>, 48)
      items == DerItems(body)
      Limit(item) == LET parts == DerItems(item.body) IN [base |-> NodeReadGeneral(parts[1]), isPlain |-> \A i \in 2..Len(parts) : parts[i].tag = 128 /\ BigFrom(parts[i].body) = <<>>]
      Of(tag) == LET part == TlsPart(items, {tag}) IN IF part = Absent THEN <<>> ELSE LET listed == DerItems(part.body) IN [i \in DOMAIN listed |-> Limit(listed[i])] @@ <<>>
  IN IF body \in {Absent, Empty} THEN Absent ELSE [allowed |-> Of(160), refused |-> Of(161)]
\* A common name that looks like a host's: Absent for one that doesn't, or Empty for one with a zero in it.
TlsCommonHost(entry) ==
  LET text == NodeNameUtf8(entry.tag, entry.octets)
      zeros == SelectSeq([i \in DOMAIN text |-> i] @@ <<>>, LAMBDA i : text[i] # 0)
      name == IF zeros = <<>> THEN <<>> ELSE SubSeq(text, 1, zeros[Len(zeros)])
      IsInside(i) == i > 1 /\ i < Len(name)
      IsGood(i) ==
        \/ name[i] \in (48..57 \cup 65..90 \cup 97..122 \cup {95})
        \/ (name[i] = 45 /\ IsInside(i))
        \/ (IF name[i] = 46 /\ IsInside(i) THEN name[i + 1] \notin {45, 46} /\ name[i - 1] # 45 ELSE FALSE)
  IN IF 0 \in Range(name) THEN Empty ELSE IF 46 \in Range(name) /\ \A i \in DOMAIN name : IsGood(i) THEN name ELSE Absent
TlsNamesFaults(chain) ==
  LET size == Len(chain)
      General(tag, body, parts) == [tag |-> tag, body |-> body, parts |-> parts]
      Fault(i, limits) ==
        LET certificate == chain[i].certificate
            others == IF NodeAltNames(certificate) \in {Absent, Empty} THEN <<>> ELSE NodeAltNames(certificate)
            mails == SelectSeq(certificate.subject, LAMBDA entry : entry.oid = DigestHexOctets(N("2a864886f70d010901")))
            commons == SelectSeq(certificate.subject, LAMBDA entry : entry.oid = <<85, 4, 3>>)
            hosts == SelectSeq([j \in DOMAIN commons |-> TlsCommonHost(commons[j])] @@ <<>>, LAMBDA host : host # Absent)
            Next(got, name) == IF got # 0 THEN got ELSE IF name = Empty THEN 53 ELSE TlsNameFault(name, limits)
            own == IF certificate.subject = <<>> THEN <<>>
                   ELSE <<General(164, <<>>, certificate.subject)>> \o [j \in DOMAIN mails |-> IF mails[j].tag = 22 THEN General(129, mails[j].octets, <<>>) ELSE Empty]
            isNamed == \E j \in DOMAIN others : others[j].tag = 130
            last == IF i > 1 \/ isNamed THEN <<>> ELSE [j \in DOMAIN hosts |-> IF hosts[j] = Empty THEN Empty ELSE General(130, hosts[j], <<>>)]
            did == WebFold(Next, 0, own \o others \o last)
        IN IF did = 0 THEN <<>> ELSE <<did>>
      Faults(i) ==
        LET above == SelectSeq(Reverse([j \in 1..size |-> j]), LAMBDA j : j > i /\ TlsNameLimits(chain[j]) # Absent)
        IN IF i > 1 /\ chain[i].isOwn THEN <<>> ELSE ConcatMap(above, LAMBDA j : Fault(i, TlsNameLimits(chain[j])))
  IN ConcatMap(Reverse([i \in 1..size |-> i]), Faults)

\* Keys that Node.js never accepts, by the digests of their information.
TlsBlockedKeys == {DigestHexOctets(digits) : digits \in {N("49dd353dc2b919a3770645117d0e60c16115e7d1bc259eefe734b00ea434fe5f"), N("5c0660a2b164910d8ff589c18e14552e9e0ec237dcefe2cb736d41a4811f81a0"), N("63ecefee431d49523bc1136c4e72d0206a477086caf606cd5cf025686c109cf8"), N("92c063d67e8f14db71d288e11266ffdaf69cbf115f7bab14f3bc2f68d25e0e30"), N("ebed6475c2c2d80fcb199f3fe8dd6e6b3ce60b77eb15d4e42c3dec0c6f5b5105"), N("ec4ffa1ad0ac88081314b7aaffef6a91f97cd57291bb5ba686c5415f5eb4f6b6"), N("43bffa19d6ef651451f6841e019931e96f6f2eaeff28ab4b6f1ce4576de2717b"), N("e0254c7fcdc265e2f0f8a428dabb75ab4ae039b4872d62f5ee57f0877d5a8a41"), N("41c2d1c42468466a54248369f6659a9552c5a416f8d5fcd8dd55a875d720aac2")}}
TlsChainIsBlocked(links) == \E i \in DOMAIN links : DigestOf("SHA-256", links[i].certificate.info) \in TlsBlockedKeys
TlsTrustedLinks(trust, others) == TlsLinks(NodeTrusted(trust, others))
TlsVerifyChain(ssl, chain, now) ==
  LET sent == WebWhole(TlsLinks(chain))
      trust == ssl.tls.trust
      trusted == WebWhole(TlsTrustedLinks(trust, chain))
      level == ssl.tls.level
      built == TlsChainBuild(sent[1], sent, trusted, trust.isPartial, now)
      links == built.chain
      size == Len(links)
      weak == IF TlsKeyIsWeak(sent[1], level) THEN <<66>> ELSE <<>>
      start == IF built.status = "trusted" THEN <<>> ELSE IF weak # <<>> THEN weak ELSE IF size > TlsChainLimit THEN <<22>> ELSE IF links[size].isRoot /\ ~links[size].marks.isDamaged THEN (IF size = 1 THEN <<18>> ELSE <<19>>)
               ELSE IF built.count < size THEN <<2>> ELSE <<20>>
      revocations == WebWhole([i \in DOMAIN trust.lists |-> TlsRevocations(trust.lists[i])] @@ <<>>)
      revoked == IF revocations = <<>> THEN <<>> ELSE ConcatMap([i \in 1..size |-> i], LAMBDA i : TlsRevokedFaults(links, i, revocations, now, 0))
      faults == IF built.status = "failed" THEN <<1>>
                ELSE weak \o start \o TlsExtensionFaults(links, ~ssl.isServer) \o TlsStrengthFaults(links, level) \o revoked \o TlsSignatureFaults(links, trust.isPartial, now) \o TlsNamesFaults(links)
      result == IF faults = <<>> THEN 0 ELSE faults[Len(faults)]
  IN IF TlsChainIsBlocked(links) \/ (result # 0 /\ TlsChainIsBlocked(sent)) THEN 23 ELSE result
\* The certificates that a side sends after its own where it was given none: the chain that it trusts, whether or not that is whole.
TlsStoredChain(tls, der, now) ==
  LET trusted == WebWhole(TlsTrustedLinks(tls.trust, <<der>>))
      built == TlsChainGrow([chain |-> <<TlsLinkOf(der)>>, sent |-> <<>>, count |-> 1, status |-> "untrusted"], trusted, tls.trust.isPartial, FALSE, now)
  IN [i \in 1..(Len(built.chain) - 1) |-> built.chain[i + 1].certificate.der] @@ <<>>
