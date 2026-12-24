\* Certificates (crypto_x509.cc, ncrypto.cc) as OpenSSL reads them: RFC 5280's fields, each name a list of entries
\* [set, oid, tag, octets], where the entries of one set are those of one relative name.
NodeCertificateLabels == {N("CERTIFICATE"), N("X509 CERTIFICATE"), N("TRUSTED CERTIFICATE")}
\* The number of an INTEGER's octets as [isNegative, number], or Empty where they aren't the shortest.
NodeSignedOf(body) ==
  LET whole == BigFrom(body)
      isNegative == body[1] >= 128
      isLong == IF Len(body) < 2 THEN FALSE ELSE (body[1] = 0 /\ body[2] < 128) \/ (body[1] = 255 /\ body[2] >= 128)
  IN IF body = <<>> THEN Empty ELSE IF isLong THEN Empty ELSE [isNegative |-> isNegative, number |-> IF isNegative THEN BNSub(BNPow2(8 * Len(body)), whole) ELSE whole]

\* The strings of names. Their UTF-8, or Empty for text that isn't well formed.
NodeNameWide(octets, size) ==
  LET Value(i) == WebFold(LAMBDA sum, j : IF sum > 65535 THEN sum ELSE 256 * sum + octets[size * (i - 1) + j], 0, [j \in 1..size |-> j])
      codes == [i \in 1..(Len(octets) \div size) |-> Value(i)]
      Units(code) == IF code < 65536 THEN <<code>> ELSE <<55296 + ((code - 65536) \div 1024), 56320 + ((code - 65536) % 1024)>>
  IN IF Len(octets) % size # 0 THEN Empty ELSE IF \E i \in DOMAIN codes : codes[i] \in 55296..57343 \/ codes[i] > 1114111 THEN Empty ELSE NodeBytesOf(ConcatMap(codes, Units), NodeUtf8)
NodeNameUtf8(tag, octets) ==
  CASE tag = 12 -> (IF NodeBytesOf(NodeTextOf(octets, NodeUtf8), NodeUtf8) = octets THEN octets ELSE Empty)
    [] tag = 30 -> NodeNameWide(octets, 2)
    [] tag = 28 -> NodeNameWide(octets, 4)
    [] OTHER -> NodeBytesOf(octets, NodeUtf8)
NodeNameIsText(tag) == tag \in {12, 18, 19, 20, 22, 23, 24, 26, 28, 30}
NodeReadNameEntry(set, item) ==
  LET parts == DerItems(item.body)
      value == parts[2]
      octets == CASE value.tag = 3 -> SubSeq(value.body, 2, Len(value.body)) [] value.tag = 48 -> DerItem(48, value.body) [] OTHER -> value.body
  IN IF item.tag # 48 \/ ~DerHas(parts, <<6>>) THEN Empty ELSE IF Len(parts) # 2 \/ value.tag \notin {3, 12, 18, 19, 20, 22, 28, 30, 48} THEN Empty
     ELSE IF NodeNameUtf8(value.tag, octets) = Empty THEN Empty ELSE [set |-> set, oid |-> parts[1].body, tag |-> value.tag, octets |-> octets]
NodeReadName(body) ==
  LET sets == DerItems(body)
      Entries(i) == LET items == DerItems(sets[i].body) IN IF sets[i].tag # 49 \/ items = Empty THEN <<Empty>> ELSE [j \in DOMAIN items |-> NodeReadNameEntry(i, items[j])]
      all == ConcatMap([i \in DOMAIN sets |-> i], Entries)
  IN IF sets = Empty THEN Empty ELSE IF \E i \in DOMAIN all : all[i] = Empty THEN Empty ELSE all
\* A name's text (a_strex.c): that of the certificate's own names, or the reversed one of a directory name.
NodeNameEscaped(octets, isDirectory) ==
  LET size == Len(octets)
      Shown(i) ==
        LET octet == octets[i]
            isMarked == octet \in {34, 43, 44, 59, 60, 62, 92} \/ (octet = 32 /\ i \in {1, size}) \/ (octet = 35 /\ i = 1 /\ size > 1)
        IN IF isMarked THEN <<92, octet>> ELSE IF ~isDirectory /\ (octet < 32 \/ octet = 127) THEN <<92>> \o WebUpper(NodeTextOf(<<octet>>, NodeHex)) ELSE <<octet>>
  IN ConcatMap([i \in 1..size |-> i], Shown)
NodeNameText(entries, isDirectory) ==
  LET order == IF isDirectory THEN Reverse(entries) ELSE entries
      Between(i) == IF i = 1 THEN <<>> ELSE IF order[i - 1].set = order[i].set THEN (IF isDirectory THEN N("+") ELSE N(" + ")) ELSE IF isDirectory THEN N(",") ELSE <<10>>
      Value(entry) ==
        IF isDirectory /\ (~NodeNameIsText(entry.tag) \/ NodeObjectKey(entry.oid) \notin DOMAIN NodeObjectNames)
        THEN N("#") \o WebUpper(NodeTextOf(CASE entry.tag = 48 -> entry.octets [] entry.tag = 3 -> DerItem(3, <<0>> \o entry.octets) [] OTHER -> DerItem(entry.tag, entry.octets), NodeHex))
        ELSE NodeNameEscaped(NodeNameUtf8(entry.tag, entry.octets), isDirectory)
  IN ConcatMap([i \in DOMAIN order |-> i], LAMBDA i : Between(i) \o NodeObjectName(order[i].oid, FALSE) \o N("=") \o Value(order[i]))
\* What two equal names have in common: OpenSSL ignores case and spaces, but only of ASCII.
NodeNameCore(entries) ==
  LET IsSpace(octet) == octet = 32 \/ octet \in 9..13
      Squeezed(octets) == LET words == SelectSeq(WebSplitOn([i \in DOMAIN octets |-> IF IsSpace(octets[i]) THEN 32 ELSE octets[i]], 32), LAMBDA word : word # <<>>) IN JoinUnits(words, <<32>>)
      Core(entry) == IF entry.tag \in {3, 18, 48} THEN <<entry.tag, entry.octets>> ELSE <<12, WebLower(Squeezed(NodeNameUtf8(entry.tag, entry.octets)))>>
  IN [i \in DOMAIN entries |-> <<IF i = 1 THEN FALSE ELSE entries[i - 1].set = entries[i].set, entries[i].oid, Core(entries[i])>>] @@ <<>>

\* Times (a_time.c) as [time, fraction], or Empty for one that isn't possible.
NodeReadTime(item) ==
  LET u == item.body
      from == IF item.tag = 23 THEN 2 ELSE 4
      IsDigits(at, count) == at + count - 1 <= Len(u) /\ \A i \in at..(at + count - 1) : IF i > Len(u) THEN FALSE ELSE u[i] \in 48..57
      Pair(at) == 10 * (u[at] - 48) + u[at + 1] - 48
      hasSeconds == IF Len(u) < from + 9 THEN TRUE ELSE u[from + 9] \notin {90, 43, 45}
      dot == from + (IF hasSeconds THEN 11 ELSE 9)
      hasFraction == IF Len(u) < dot THEN FALSE ELSE item.tag = 24 /\ u[dot] = 46
      zone == IF hasFraction THEN CHOOSE i \in (dot + 1)..(Len(u) + 1) : (IF i > Len(u) THEN TRUE ELSE u[i] \notin 48..57) /\ \A j \in (dot + 1)..(i - 1) : u[j] \in 48..57 ELSE dot
      year == IF item.tag = 23 THEN Pair(1) + (IF Pair(1) < 50 THEN 2000 ELSE 1900) ELSE 100 * Pair(1) + Pair(3)
      month == Pair(from + 1)
      day == Pair(from + 3)
      hour == Pair(from + 5)
      minute == Pair(from + 7)
      second == IF hasSeconds THEN Pair(from + 9) ELSE 0
      isZulu == zone = Len(u) /\ u[Len(u)] = 90
      isShifted == IF zone + 4 # Len(u) THEN FALSE ELSE u[zone] \in {43, 45} /\ IsDigits(zone + 1, 4)
      shift == IF ~isShifted THEN 0 ELSE (IF u[zone] = 45 THEN 1 ELSE -1) * (60 * Pair(zone + 1) + Pair(zone + 3))
      leap == IF IsLeapYear(year) THEN 1 ELSE 0
      isDay == month \in 1..12 /\ day >= 1 /\ day <= MonthStart(month, leap) - MonthStart(month - 1, leap)
      time == MakeDate(MakeDay(NumFromInt(year), NumFromInt(month - 1), NumFromInt(day)), MakeTime(NumFromInt(hour), NumFromInt(minute + shift), NumFromInt(second), PosZero))
  IN IF ~IsDigits(1, from + 8) THEN Empty ELSE IF hasSeconds /\ ~IsDigits(from + 9, 2) THEN Empty ELSE IF hasFraction /\ zone = dot + 1 THEN Empty ELSE IF ~isZulu /\ ~isShifted THEN Empty
     ELSE IF isShifted /\ (Pair(zone + 1) > 12 \/ Pair(zone + 3) > 59) THEN Empty ELSE IF ~isDay \/ hour > 23 \/ minute > 59 \/ second > 59 THEN Empty
     ELSE [time |-> time, fraction |-> IF hasFraction /\ dot = 15 THEN SubSeq(u, dot, zone - 1) ELSE <<>>]
NodeTimeText(item) ==
  LET read == NodeReadTime(item)
      parts == DateFields(read.time)
      Two(number) == <<48 + (number \div 10), 48 + (number % 10)>>
      months == <<N("Jan"), N("Feb"), N("Mar"), N("Apr"), N("May"), N("Jun"), N("Jul"), N("Aug"), N("Sep"), N("Oct"), N("Nov"), N("Dec")>>
  IN IF read = Empty THEN N("Bad time value")
     ELSE months[parts.month + 1] \o (IF parts.date < 10 THEN <<32, 32>> ELSE <<32>>) \o IntUnits(parts.date) \o <<32>> \o Two(parts.hour) \o <<58>> \o Two(parts.minute) \o <<58>> \o Two(parts.second)
          \o read.fraction \o <<32>> \o IntUnits(parts.year) \o N(" GMT")

\* The names of the alternative name extension, as [tag, body, parts], or Empty.
NodeReadGeneral(item) ==
  LET parts == DerItems(item.body)
      Of(more) == [tag |-> item.tag, body |-> item.body, parts |-> more]
      name == NodeReadName(parts[1].body)
      value == DerItems(parts[2].body)
  IN CASE item.tag \in {129, 130, 134, 135} -> Of(<<>>)
       [] item.tag = 136 -> (IF item.body = <<>> THEN Empty ELSE Of(<<>>))
       [] item.tag \in {163, 165} -> (IF parts = Empty THEN Empty ELSE Of(<<>>))
       [] item.tag = 164 -> (IF ~DerHas(parts, <<48>>) THEN Empty ELSE IF Len(parts) # 1 \/ name = Empty THEN Empty ELSE Of(name))
       [] item.tag = 160 -> (IF ~DerHas(parts, <<6, 160>>) THEN Empty ELSE IF Len(parts) # 2 \/ value = Empty THEN Empty ELSE IF Len(value) # 1 THEN Empty ELSE Of(<<parts[1], value[1]>>))
       [] OTHER -> Empty
NodeReadGenerals(items) ==
  LET all == [i \in DOMAIN items |-> NodeReadGeneral(items[i])] IN IF items = Empty THEN Empty ELSE IF \E i \in DOMAIN all : all[i] = Empty THEN Empty ELSE all @@ <<>>
\* A name that could be mistaken for more than one is quoted and escaped as JSON would.
NodeAltText(octets, isUtf8, prefix) ==
  LET IsPlain(octet) == octet \notin {34, 39, 44, 92} /\ octet >= 32 /\ octet # 127 /\ (isUtf8 \/ octet < 127)
      Shown(octet) == CASE octet = 92 -> <<92, 92>> [] octet = 34 -> <<92, 34>> [] octet \in 32..126 /\ octet # 44 -> <<octet>> [] isUtf8 /\ octet >= 128 -> <<octet>> [] OTHER -> N("\\u00") \o NodeTextOf(<<octet>>, NodeHex)
  IN IF \A i \in DOMAIN octets : IsPlain(octets[i]) THEN prefix \o octets ELSE <<34>> \o prefix \o ConcatMap(octets, Shown) \o <<34>>
NodeOtherNames ==
  <<<<DigestHexOctets(N("2b06010505070809")), N("SmtpUTF8Mailbox:"), 12>>, <<DigestHexOctets(N("2b06010505070805")), N("XmppAddr:"), 12>>, <<DigestHexOctets(N("2b06010505070807")), N("SRVName:"), 22>>,
    <<DigestHexOctets(N("2b060104018237140203")), N("UPN:"), 12>>, <<DigestHexOctets(N("2b06010505070808")), N("NAIRealm:"), 12>>>>
\* A number's digits as BN_print writes them.
NodeHexNumber(number) == LET digits == WebUpper(NodeTextOf(BigTo(number, IF number = <<>> THEN 1 ELSE BigSize(number)), NodeHex)) IN IF digits[1] = 48 THEN Tail(digits) ELSE digits
NodeGeneralText(general) ==
  LET body == general.body
      others == SelectSeq(NodeOtherNames, LAMBDA row : row[1] = general.parts[1].body /\ row[3] = general.parts[2].tag)
  IN CASE general.tag = 130 -> N("DNS:") \o NodeAltText(body, FALSE, <<>>)
       [] general.tag = 129 -> N("email:") \o NodeAltText(body, FALSE, <<>>)
       [] general.tag = 134 -> N("URI:") \o NodeAltText(body, FALSE, <<>>)
       [] general.tag = 164 -> N("DirName:") \o NodeAltText(NodeNameText(general.parts, TRUE), TRUE, <<>>)
       [] general.tag = 136 -> N("Registered ID:") \o NodeDotted(body)
       [] general.tag = 163 -> N("X400Name:<unsupported>")
       [] general.tag = 165 -> N("EdiPartyName:<unsupported>")
       [] general.tag = 160 -> N("othername:") \o (IF others = <<>> THEN N("<unsupported>") ELSE NodeAltText(general.parts[2].body, others[1][3] = 12, others[1][2]))
       [] Len(body) = 4 -> N("IP Address:") \o JoinUnits([i \in 1..4 |-> IntUnits(body[i])], N("."))
       [] Len(body) = 16 -> N("IP Address:") \o JoinUnits([i \in 1..8 |-> NodeHexNumber(BigFrom(SubSeq(body, 2 * i - 1, 2 * i)))], N(":"))
       [] OTHER -> N("IP Address:<invalid length=") \o IntUnits(Len(body)) \o N(">")

\* A certificate, or Empty.
NodeReadExtension(item) ==
  LET parts == DerItems(item.body)
      last == parts[Len(parts)]
  IN IF item.tag # 48 \/ ~DerHas(parts, <<6>>) THEN Empty ELSE IF Len(parts) \notin {2, 3} \/ last.tag # 4 THEN Empty ELSE IF Len(parts) = 3 /\ parts[2].tag # 1 THEN Empty
     ELSE [oid |-> parts[1].body, isCritical |-> Len(parts) = 3 /\ parts[2].body # <<0>>, value |-> last.body]
NodeReadCertificate(octets) ==
  LET first == NodeDerFirst(octets)
      outer == DerItems(first.body)
      items == DerItems(outer[1].body)
      from == IF items[1].tag = 160 THEN 1 ELSE 0
      Item(i) == items[from + i]
      more == SubSeq(items, from + 7, Len(items))
      times == DerItems(Item(4).body)
      versions == DerItems(items[1].body)
      listed == SelectSeq(more, LAMBDA item : item.tag = 163)
      lists == IF listed = <<>> THEN <<>> ELSE DerItems(listed[1].body)
      sent == DerItems(lists[1].body)
      extensions == IF listed = <<>> THEN <<>> ELSE [i \in DOMAIN sent |-> NodeReadExtension(sent[i])]
      issuer == NodeReadName(Item(3).body)
      subject == NodeReadName(Item(5).body)
      number == IF from = 0 THEN [isNegative |-> FALSE, number |-> <<>>] ELSE NodeSignedOf(versions[1].body)
      IsTime(item) == IF item.tag = 23 THEN Len(item.body) >= 13 ELSE item.tag = 24 /\ Len(item.body) >= 15
      IsAlgorithm(item) == IF item.tag # 48 THEN FALSE ELSE LET parts == DerItems(item.body) IN IF ~DerHas(parts, <<6>>) THEN FALSE ELSE Len(parts) < 3
      isShaped == IF first = Empty THEN FALSE ELSE IF first.tag # 48 \/ ~DerHas(outer, <<48, 48, 3>>) THEN FALSE ELSE Len(outer) = 3 /\ outer[3].body # <<>> /\ DerHas(items, <<>>) /\ items # <<>>
      isFilled == IF ~isShaped THEN FALSE ELSE DerHas(items, (IF from = 1 THEN <<160>> ELSE <<>>) \o <<2, 48, 48, 48, 48, 48>>)
      isOrdered == \A i \in DOMAIN more : more[i].tag \in {129, 130, 163} /\ (IF i = 1 THEN TRUE ELSE more[i - 1].tag < more[i].tag)
      isListed == IF listed = <<>> THEN TRUE ELSE IF ~DerHas(lists, <<48>>) THEN FALSE ELSE Len(lists) = 1 /\ sent # Empty
      isTimed == IF ~DerHas(times, <<>>) THEN FALSE ELSE IF Len(times) # 2 THEN FALSE ELSE IsTime(times[1]) /\ IsTime(times[2])
      isNumbered == IF from = 0 THEN TRUE ELSE IF ~DerHas(versions, <<2>>) THEN FALSE ELSE Len(versions) = 1 /\ number # Empty
  IN IF ~isFilled THEN Empty ELSE IF ~isOrdered \/ ~isListed \/ ~isTimed \/ ~isNumbered \/ ~IsAlgorithm(outer[2]) \/ ~IsAlgorithm(Item(2)) THEN Empty
     ELSE IF issuer = Empty \/ subject = Empty \/ NodeSignedOf(Item(1).body) = Empty \/ NodeDerList(DerItem(48, Item(6).body)) = Empty THEN Empty
     ELSE IF \E i \in DOMAIN extensions : extensions[i] = Empty THEN Empty
     ELSE [der |-> DerItem(48, first.body), tbs |-> DerItem(48, outer[1].body), algorithm |-> outer[2].body, signature |-> outer[3].body, version |-> number, serial |-> Item(1).body, inner |-> Item(2).body,
           issuer |-> issuer, issuerBody |-> Item(3).body, times |-> times, subject |-> subject, subjectBody |-> Item(5).body, info |-> DerItem(48, Item(6).body), extensions |-> extensions]

\* What an extension holds: Absent without it, or Empty where there are two or it is damaged.
NodeExtension(certificate, oid) ==
  LET found == SelectSeq(certificate.extensions, LAMBDA extension : extension.oid = oid) IN IF found = <<>> THEN Absent ELSE IF Len(found) > 1 THEN Empty ELSE DerItems(found[1].value)
\* The one item of some tag.
NodeExtensionItem(certificate, oid, tag) ==
  LET items == NodeExtension(certificate, oid) IN IF items = Absent THEN Absent ELSE IF items = Empty THEN Empty ELSE IF Len(items) # 1 THEN Empty ELSE IF items[1].tag # tag THEN Empty ELSE items[1].body
NodeOidUsage == <<85, 29, 15>>
NodeOidPurposes == <<85, 29, 37>>
NodeOidAltName == <<85, 29, 17>>
NodeOidAccess == DigestHexOctets(N("2b06010505070101"))
NodeOidProxy == DigestHexOctets(N("2b0601050507010e"))
\* The generals of the alternative name.
NodeAltNames(certificate) == LET body == NodeExtensionItem(certificate, NodeOidAltName, 48) IN IF body = Absent THEN Absent ELSE IF body = Empty THEN Empty ELSE NodeReadGenerals(DerItems(body))
NodePurposes(certificate) ==
  LET body == NodeExtensionItem(certificate, NodeOidPurposes, 48)
      items == DerItems(body)
  IN IF body = Absent THEN Absent ELSE IF body = Empty THEN Empty ELSE IF items = Empty THEN Empty ELSE IF \E i \in DOMAIN items : items[i].tag # 6 THEN Empty ELSE [i \in DOMAIN items |-> items[i].body] @@ <<>>
\* What OpenSSL keeps of the extensions (v3_purp.c): the authority, the use of the key and the identifiers of keys.
NodeCertificateMarks(certificate) ==
  LET basic == NodeExtensionItem(certificate, <<85, 29, 19>>, 48)
      limits == IF basic \in {Absent, Empty} THEN <<>> ELSE DerItems(basic)
      isAuthority == IF ~DerHas(limits, <<1>>) THEN FALSE ELSE limits[1].body # <<0>>
      depth == IF limits = <<>> THEN Absent ELSE IF limits[Len(limits)].tag = 2 THEN limits[Len(limits)].body ELSE Absent
      tags == [i \in DOMAIN limits |-> limits[i].tag] @@ <<>>
      isBasic == IF basic = Absent THEN TRUE ELSE IF basic = Empty THEN FALSE ELSE IF limits = Empty THEN FALSE ELSE tags \in {<<>>, <<1>>, <<2>>, <<1, 2>>} /\ (IF depth \in {Absent, <<>>} THEN depth = Absent ELSE depth[1] < 128)
      bits == NodeExtensionItem(certificate, NodeOidUsage, 3)
      isUsed == IF bits = Absent THEN TRUE ELSE IF bits = Empty THEN FALSE ELSE \E i \in 2..Len(bits) : i < 4 /\ bits[i] # 0
      own == NodeExtensionItem(certificate, <<85, 29, 14>>, 4)
      issuer == NodeExtensionItem(certificate, <<85, 29, 35>>, 48)
      others == {<<85, 29, 30>>, <<85, 29, 31>>, NodeOidProxy, DigestHexOctets(N("6086480186f8420101")), DigestHexOctets(N("2b06010505070107")), DigestHexOctets(N("2b06010505070108"))}
      isDamaged == ~isBasic \/ ~isUsed \/ own = Empty \/ (IF issuer = Absent THEN FALSE ELSE IF issuer = Empty THEN TRUE ELSE DerItems(issuer) = Empty) \/ NodeAltNames(certificate) = Empty \/ NodePurposes(certificate) = Empty \/ (\E oid \in others : NodeExtension(certificate, oid) = Empty)
  IN [isDamaged |-> isDamaged, isAuthority |-> isAuthority, usage |-> IF bits = Absent \/ ~isUsed THEN Absent ELSE bits[2], own |-> own, issuer |-> issuer]
NodeUsageHas(marks, bit) == IF marks.usage = Absent THEN TRUE ELSE (marks.usage \div bit) % 2 = 1

\* The digest and the kind of key of a signature's algorithm.
NodeSignatureRows ==
  LET Rsa(last) == DigestHexOctets(N("2a864886f70d0101")) \o <<last>>
      Nist(last) == DigestHexOctets(N("6086480165030403")) \o <<last>>
      Curve(last) == DigestHexOctets(N("2a8648ce3d0403")) \o <<last>>
  IN <<<<Rsa(4), "MD5", "RSA">>, <<Rsa(5), "SHA-1", "RSA">>, <<Rsa(11), "SHA-256", "RSA">>, <<Rsa(12), "SHA-384", "RSA">>, <<Rsa(13), "SHA-512", "RSA">>, <<Rsa(14), "SHA-224", "RSA">>, <<Rsa(10), Absent, "RSA-PSS">>,
       <<DigestHexOctets(N("2b2403030102")), "RIPEMD-160", "RSA">>, <<DigestHexOctets(N("2b0e030203")), "MD5", "RSA">>, <<DigestHexOctets(N("2b0e03021d")), "SHA-1", "RSA">>,
       <<Nist(13), "SHA3-224", "RSA">>, <<Nist(14), "SHA3-256", "RSA">>, <<Nist(15), "SHA3-384", "RSA">>, <<Nist(16), "SHA3-512", "RSA">>,
       <<DigestHexOctets(N("2a8648ce380403")), "SHA-1", "DSA">>, <<DigestHexOctets(N("2b0e03021b")), "SHA-1", "DSA">>, <<Nist(1), "SHA-224", "DSA">>, <<Nist(2), "SHA-256", "DSA">>,
       <<DigestHexOctets(N("2a8648ce3d0401")), "SHA-1", "EC">>, <<Curve(1), "SHA-224", "EC">>, <<Curve(2), "SHA-256", "EC">>, <<Curve(3), "SHA-384", "EC">>, <<Curve(4), "SHA-512", "EC">>,
       <<Nist(9), "SHA3-224", "EC">>, <<Nist(10), "SHA3-256", "EC">>, <<Nist(11), "SHA3-384", "EC">>, <<Nist(12), "SHA3-512", "EC">>, <<DigestHexOctets(N("2a811ccf55018375")), "SM3", "SM2">>>>
     \o ConcatMap(NodeKeyTable, LAMBDA row : IF NodeKeyIsEdwards(row[1]) \/ NodeKeyIsHashed(row[1]) \/ (NodeKeyIsSeeded(row[1]) /\ ~NodeKeyIsKem(row[1])) THEN <<<<row[3], Absent, row[1]>>>> ELSE <<>>)
NodeSignatureRow(body) == LET oid == DerItems(body)[1].body IN LET found == SelectSeq(NodeSignatureRows, LAMBDA row : row[1] = oid) IN IF found = <<>> THEN Absent ELSE found[1]
NodeSignatureFits(row, key) == key.name = row[3] \/ (key.name = "RSA" /\ row[3] = "RSA-PSS")
\* The key that a certificate has, or Empty.
NodeCertifiedKey(certificate) == NodeReadSpki(certificate.info)
\* If a certificate is the one that an identifier of an authority's key names.
NodeIsAuthority(issuer, named) ==
  LET parts == DerItems(named)
      own == NodeCertificateMarks(issuer).own
      Part(tag) == IF named = Absent THEN Absent ELSE LET found == SelectSeq(parts, LAMBDA item : item.tag = tag) IN IF found = <<>> THEN Absent ELSE found[1].body
      names == IF Part(161) = Absent THEN <<>> ELSE SelectSeq(NodeReadGenerals(DerItems(Part(161))), LAMBDA general : general.tag = 164)
  IN IF Part(128) # Absent /\ own # Absent /\ Part(128) # own THEN FALSE ELSE IF Part(130) # Absent /\ Part(130) # issuer.serial THEN FALSE
     ELSE IF names = <<>> THEN TRUE ELSE NodeNameCore(names[1].parts) = NodeNameCore(issuer.issuer)
\* If a certificate looks like another's issuer, and if it may be, neither of which looks at the signature.
NodeIsLikelyIssuer(issuer, certificate) ==
  LET row == NodeSignatureRow(certificate.inner)
      key == NodeCertifiedKey(issuer)
  IN IF NodeNameCore(issuer.subject) # NodeNameCore(certificate.issuer) THEN FALSE ELSE IF NodeCertificateMarks(issuer).isDamaged \/ NodeCertificateMarks(certificate).isDamaged THEN FALSE
     ELSE IF ~NodeIsAuthority(issuer, NodeCertificateMarks(certificate).issuer) \/ key = Empty \/ row = Absent THEN FALSE ELSE NodeSignatureFits(row, key)
NodeHasIssued(issuer, certificate) == NodeIsLikelyIssuer(issuer, certificate) /\ NodeUsageHas(NodeCertificateMarks(issuer), IF NodeExtension(certificate, NodeOidProxy) = Absent THEN 4 ELSE 128)
\* If a key made the certificate's signature.
NodeIsCertified(certificate, key) ==
  LET row == NodeSignatureRow(certificate.algorithm)
      items == DerItems(certificate.algorithm)
      salted == NodeReadPss(IF Len(items) = 2 THEN items[2] ELSE Absent)
      isSalted == row[3] = "RSA-PSS"
      options == [padding |-> IF isSalted THEN 6 ELSE Absent, salt |-> IF isSalted THEN salted.salt ELSE Absent, isDer |-> TRUE, context |-> <<>>, isStream |-> FALSE]
      judge == IF isSalted THEN [key EXCEPT !.name = "RSA-PSS", !.pss = salted] ELSE key
      did == NodeVerify(judge, IF isSalted THEN salted.hash ELSE row[2], certificate.tbs, Tail(certificate.signature), options)
  IN IF certificate.algorithm # certificate.inner \/ certificate.signature[1] # 0 \/ row = Absent THEN FALSE ELSE IF ~NodeSignatureFits(row, key) THEN FALSE ELSE IF isSalted /\ salted \in {Absent, NodeLostPss} THEN FALSE ELSE did.isGood

\* If a certificate is for a host, an address of mail or of the Internet (v3_utl.c), as what matched, Absent for no match or Empty for a name that has no text.
NodeHostFlag(flags, bit) == (flags \div bit) % 2 = 1
NodeSkipsLabel(pattern, subject, flags) ==
  LET extra == Len(pattern) - Len(subject)
      skipped == SubSeq(pattern, 1, extra)
  IN IF extra <= 0 \/ ~NodeHostFlag(flags, 32768) THEN pattern ELSE IF 0 \in Range(skipped) \/ (NodeHostFlag(flags, 16) /\ 46 \in Range(skipped)) THEN pattern ELSE SubSeq(pattern, extra + 1, Len(pattern))
NodeHostIs(pattern, subject, flags) == LET kept == NodeSkipsLabel(pattern, subject, flags) IN WebLower(kept) = WebLower(subject) /\ 0 \notin Range(kept)
\* The place of the one star that a pattern may have, or 0.
NodeHostStar(p, flags) ==
  LET size == Len(p)
      dots == {i \in 1..size : p[i] = 46}
      stars == {i \in 1..size : p[i] = 42}
      star == CHOOSE i \in stars : TRUE
      IsStart(i) == IF i = 1 THEN TRUE ELSE p[i - 1] = 46
      IsEnd(i) == IF i = size THEN TRUE ELSE p[i + 1] = 46
      IsKnown(unit) == unit \in 48..57 \/ unit \in 65..90 \/ unit \in 97..122 \/ unit \in {42, 45, 46}
      isCoded == WebLower(SubSeq(p, 1, IF size < 4 THEN size ELSE 4)) = N("xn--")
  IN IF Cardinality(stars) # 1 \/ Cardinality(dots) < 2 THEN 0 ELSE IF \E i \in 1..size : ~IsKnown(p[i]) \/ (p[i] \in {45, 46} /\ IsStart(i)) \/ (p[i] = 45 /\ IsEnd(i)) THEN 0
     ELSE IF p[size] = 46 \/ (\E i \in dots : i < star) \/ (star > 1 /\ isCoded) THEN 0 ELSE IF NodeHostFlag(flags, 4) /\ ~(IsStart(star) /\ IsEnd(star)) THEN 0 ELSE IF ~IsStart(star) /\ ~IsEnd(star) THEN 0 ELSE star
NodeHostFits(pattern, subject, flags) ==
  LET star == IF NodeHostFlag(flags, 2) \/ (Len(subject) > 1 /\ (IF subject = <<>> THEN FALSE ELSE subject[1] = 46)) THEN 0 ELSE NodeHostStar(pattern, flags)
      suffix == SubSeq(pattern, star + 1, Len(pattern))
      last == Len(subject) - Len(suffix)
      middle == SubSeq(subject, star, last)
      isWhole == star = 1 /\ suffix[1] = 46
      IsFree(unit) == unit \in 48..57 \/ unit \in 65..90 \/ unit \in 97..122 \/ unit = 45 \/ (unit = 46 /\ isWhole /\ NodeHostFlag(flags, 8))
  IN IF star = 0 THEN NodeHostIs(pattern, subject, flags) ELSE IF last < star - 1 THEN FALSE
     ELSE IF ~NodeHostIs(SubSeq(pattern, 1, star - 1), SubSeq(subject, 1, star - 1), flags) \/ ~NodeHostIs(SubSeq(subject, last + 1, Len(subject)), suffix, flags) THEN FALSE
     ELSE IF isWhole /\ middle = <<>> THEN FALSE ELSE IF ~isWhole /\ WebLower(FetchAt(subject, 1, 4)) = N("xn--") THEN FALSE ELSE middle = <<42>> \/ \A i \in DOMAIN middle : IsFree(middle[i])
NodeMailIs(one, other) ==
  LET size == Len(one)
      ats == {i \in 1..size : one[i] = 64 \/ other[i] = 64}
      at == CHOOSE i \in ats : \A j \in ats : j <= i
  IN IF size # Len(other) THEN FALSE ELSE IF ats = {} \/ at = 1 THEN one = other ELSE SubSeq(one, 1, at - 1) = SubSeq(other, 1, at - 1) /\ NodeHostIs(SubSeq(one, at, size), SubSeq(other, at, size), 0)
NodeCertifies(certificate, kind, subject, flags) ==
  LET names == NodeAltNames(certificate)
      dotted == IF kind = 130 /\ Len(subject) > 1 /\ (IF subject = <<>> THEN FALSE ELSE subject[1] = 46) THEN flags + 32768 ELSE flags
      Fits(octets) == IF octets = <<>> THEN FALSE ELSE CASE kind = 130 -> NodeHostFits(octets, subject, dotted) [] kind = 129 -> NodeMailIs(octets, subject) [] OTHER -> octets = subject
      IsMailbox(general) == IF general.tag # 160 \/ kind # 129 THEN FALSE ELSE general.parts[1].body = NodeOtherNames[1][1] /\ general.parts[2].tag = 12
      asked == IF names \in {Absent, Empty} THEN <<>> ELSE ConcatMap(names, LAMBDA general : IF general.tag = kind THEN <<general.body>> ELSE IF IsMailbox(general) THEN <<general.parts[2].body>> ELSE <<>>)
      common == IF kind = 130 THEN <<85, 4, 3>> ELSE DigestHexOctets(N("2a864886f70d010901"))
      hidden == ConcatMap(certificate.subject, LAMBDA entry : IF entry.oid # common THEN <<>> ELSE <<IF NodeNameIsText(entry.tag) \/ entry.octets = <<>> THEN NodeNameUtf8(entry.tag, entry.octets) ELSE Empty>>)
      good == SelectSeq(asked, Fits)
      failed == SelectSeq([i \in DOMAIN hidden |-> i], LAMBDA i : IF hidden[i] = Empty THEN TRUE ELSE Fits(hidden[i]))
  IN IF good # <<>> THEN good[1] ELSE IF asked # <<>> /\ ~NodeHostFlag(flags, 1) THEN Absent ELSE IF kind = 135 \/ NodeHostFlag(flags, 32) \/ failed = <<>> THEN Absent ELSE hidden[failed[1]]

\* The class. A certificate knows those of its chain, from itself on, and the object of its issuer.
NodeCertificateMethods ==
  <<<<"subject", N("subject")>>, <<"subjectAltName", N("subjectAltName")>>, <<"infoAccess", N("infoAccess")>>, <<"issuer", N("issuer")>>, <<"validTo", N("validTo")>>,
    <<"validFrom", N("validFrom")>>, <<"validToDate", N("validToDate")>>, <<"validFromDate", N("validFromDate")>>, <<"signatureAlgorithm", N("signatureAlgorithm")>>,
    <<"signatureAlgorithmOid", N("signatureAlgorithmOid")>>, <<"fingerprint", N("fingerprint")>>, <<"fingerprint256", N("fingerprint256")>>, <<"fingerprint512", N("fingerprint512")>>,
    <<"keyUsage", N("keyUsage")>>, <<"serialNumber", N("serialNumber")>>, <<"pem", N("pem")>>, <<"raw", N("raw")>>, <<"version", N("version")>>, <<"subjectName", N("subjectName")>>,
    <<"issuerName", N("issuerName")>>, <<"extensions", N("extensions")>>, <<"tbs", N("tbs")>>, <<"signature", N("signature")>>, <<"publicKey", N("publicKey")>>, <<"checkCA", N("checkCA")>>,
    <<"checkHost", N("checkHost")>>, <<"checkEmail", N("checkEmail")>>, <<"checkIP", N("checkIP")>>, <<"checkIssued", N("checkIssued")>>, <<"checkPrivateKey", N("checkPrivateKey")>>,
    <<"verify", N("verify")>>, <<"toLegacy", N("toLegacy")>>, <<"getIssuerCert", N("getIssuerCert")>>>>
Node_crypto_createX509CertificateClass(s, this, a) ==
  LET class == NodeBlobClass(s, "certificate", N("X509Certificate"), [i \in DOMAIN NodeCertificateMethods |-> <<<<"WebNodeCertificate", NodeCertificateMethods[i][1]>>, Str(NodeCertificateMethods[i][2])>>])
      given == Call(class.s, a[1], Undefined, <<class.v>>)
      inner == Get(given.s, Val(given), SV("1"))
  IN IF IsAbrupt(given) THEN given ELSE IF IsAbrupt(inner) THEN inner ELSE Ok(NodeKeep(inner.s, "certificateInner", Val(inner)).s, Val(given))
Node_crypto_isX509Certificate(s, this, a) == Ok(s, Bool(NodeHasSlot(s, a[1], "certificate")))
\* The certificate of PEM or DER as [certificate], or the first OpenSSL error.
NodeParseCertificate(octets) ==
  LET blocks == SelectSeq(NodePemFrom(NodePemLines(octets), 1, <<>>), LAMBDA block : block.label \in NodeCertificateLabels)
      read == NodeReadCertificate(blocks[1].octets)
      plain == NodeReadCertificate(octets)
      errors == NodeDerErrors(blocks[1].octets, <<48, 48, 3>>)
      isOpen == \E i \in DOMAIN NodePemLines(octets) : \E label \in NodeCertificateLabels : NodePemLines(octets)[i] = NodePemStart \o label \o NodePemDashes
      Pem(number, reason) == NodeSsl(number, N("PEM routines"), N("PEM_"), reason)
  IN IF blocks # <<>> /\ (IF blocks = <<>> THEN FALSE ELSE blocks[1].octets # Empty /\ read # Empty) THEN [certificate |-> read] ELSE IF plain # Empty THEN [certificate |-> plain]
     ELSE IF blocks = <<>> THEN [ssl |-> IF isOpen THEN Pem(N("04800066"), N("bad end line")) ELSE Pem(N("0480006C"), N("no start line"))]
     ELSE IF blocks[1].octets = Empty THEN [ssl |-> Pem(N("04800064"), N("bad base64 decode"))] ELSE [ssl |-> IF errors = <<>> THEN NodeDamaged ELSE errors[Len(errors)]]
NodeCertificateSlots(chain, issuer) == [certificate |-> chain, issuer |-> issuer]
\* A native object for the first of some certificates, whose issuers get theirs first.
NodeNewCertificate(s, chain) ==
  LET Step(got, i) == LET made == OrdinaryCreateFromConstructor(got.s, NodeKept(s, "certificate"), "ObjectPrototype", "ordinary", NodeCertificateSlots(SubSeq(chain, i, Len(chain)), got.v)) IN [s |-> made.s, v |-> Val(made)]
      made == WebFold(Step, [s |-> s, v |-> Absent], [i \in DOMAIN chain |-> Len(chain) + 1 - i])
  IN Ok(made.s, made.v)
NodeConstructCertificate(s, nt, a) ==
  LET read == NodeParseCertificate(WebSourceBytes(s, a[1]))
      other == Slots(s, a[1])
      isSource == IF Len(a) # 1 THEN FALSE ELSE IF ~IsObject(a[1]) THEN FALSE ELSE O(s, a[1]).class \in {"typedArray", "dataView"}
      Make(chain, issuer) == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", NodeCertificateSlots(chain, issuer))
  IN IF isSource THEN (IF "ssl" \in DOMAIN read THEN NodeThrowSsl(s, read.ssl, <<>>) ELSE Make(<<read.certificate.der>>, Absent))
     ELSE IF (IF Len(a) # 1 THEN TRUE ELSE ~NodeHasSlot(s, a[1], "certificate")) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("value must be an X509CertificateHandle or BufferSource")) ELSE Make(other.certificate, other.issuer)
Node_crypto_parseX509(s, this, a) == LET read == NodeParseCertificate(WebSourceBytes(s, a[1])) IN IF "ssl" \in DOMAIN read THEN NodeThrowSsl(s, read.ssl, <<>>) ELSE NodeNewCertificate(s, <<read.certificate.der>>)
Node_crypto_parseX509Snapshot(s, this, a) ==
  LET list == CreateListFromArrayLike(s, a[1], "all")
      values == Val(list)
      Read(i) == LET octets == WebSourceBytes(list.s, values[i]) IN LET read == NodeReadCertificate(octets) IN IF read = Empty THEN Empty ELSE IF read.der # octets THEN Empty ELSE octets
      chain == [i \in DOMAIN values |-> Read(i)] @@ <<>>
      IsView(v) == IF IsObject(v) THEN O(list.s, v).class \in {"typedArray", "dataView"} ELSE FALSE
  IN IF (IF Len(a) # 1 THEN TRUE ELSE Val(IsArray(s, a[1])) # True) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("The \"snapshot\" argument must be an Array"))
     ELSE IF IsAbrupt(list) THEN list ELSE IF \E i \in DOMAIN values : ~IsView(values[i]) THEN NodeThrow(list.s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("The \"snapshot\" entries must be ArrayBufferViews"))
     ELSE IF chain = <<>> \/ (\E i \in DOMAIN chain : chain[i] = Empty) THEN NodeThrowFailed(list.s, N("Failed to create X.509 certificate snapshot")) ELSE NodeNewCertificate(list.s, chain)
\* The buffers of some octets, as [s, list].
NodeBuffers(s, all) == WebFold(LAMBDA got, octets : LET made == NodeBuffer(got.s, octets) IN [s |-> made.s, list |-> Append(got.list, made.v)], [s |-> s, list |-> <<>>], all)
Node_crypto_getX509CertificateSnapshot(s, this, a) ==
  LET made == NodeBuffers(s, Slots(s, a[1]).certificate) IN
  IF (IF Len(a) # 1 THEN TRUE ELSE ~NodeHasSlot(s, a[1], "certificate")) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("The \"certificate\" argument must be an X509CertificateHandle")) ELSE CreateArrayFromList(made.s, made.list)

\* What the class's methods give.
NodeCertificateUnits(s, octets) == Ok(s, Str(NodeTextOf(octets, NodeUtf8)))
NodeCertificateObject(s, pairs) == NodeRecord(s, SelectSeq(pairs, LAMBDA pair : pair[2] # Absent))
\* The entries of a name by set, or undefined for one with an empty set, which OpenSSL leaves out of its entries.
NodeCertificateName(s, entries, body) ==
  LET count == IF entries = <<>> THEN 0 ELSE entries[Len(entries)].set
      Entry(got, entry) ==
        LET pairs == <<<<SV("oid"), Str(NodeDotted(entry.oid))>>>> \o (IF NodeNameIsText(entry.tag) THEN <<<<SV("value"), Str(NodeTextOf(NodeNameUtf8(entry.tag, entry.octets), NodeUtf8))>>>> ELSE <<>>)
            made == NodeRecord(got.s, pairs)
        IN [s |-> made.s, list |-> Append(got.list, Val(made))]
      Group(got, set) == LET all == WebFold(Entry, [s |-> got.s, list |-> <<>>], SelectSeq(entries, LAMBDA entry : entry.set = set)) IN LET made == CreateArrayFromList(all.s, all.list) IN [s |-> made.s, list |-> Append(got.list, Val(made))]
      sets == WebFold(Group, [s |-> s, list |-> <<>>], [i \in 1..count |-> i])
      raw == NodeBuffer(sets.s, DerItem(48, body))
      names == CreateArrayFromList(raw.s, sets.list)
  IN IF Len(DerItems(body)) # count \/ (\E set \in 1..count : \A i \in DOMAIN entries : entries[i].set # set) THEN Ok(s, Undefined) ELSE NodeRecord(names.s, <<<<SV("raw"), raw.v>>, <<SV("rdns"), Val(names)>>>>)
NodeCertificateExtensions(s, certificate) ==
  LET Step(got, extension) ==
        LET value == NodeBuffer(got.s, extension.value)
            made == NodeRecord(value.s, <<<<SV("oid"), Str(NodeDotted(extension.oid))>>, <<SV("critical"), Bool(extension.isCritical)>>, <<SV("value"), value.v>>>>)
        IN [s |-> made.s, list |-> Append(got.list, Val(made))]
      all == WebFold(Step, [s |-> s, list |-> <<>>], certificate.extensions)
  IN CreateArrayFromList(all.s, all.list)
NodeCertificateSignature(s, certificate) ==
  LET items == DerItems(certificate.algorithm)
      hasMore == Len(items) = 2
      params == NodeBuffer(s, IF hasMore THEN DerItem(items[2].tag, items[2].body) ELSE <<>>)
      algorithm == NodeRecord(params.s, <<<<SV("oid"), Str(NodeDotted(items[1].body))>>>> \o (IF hasMore THEN <<<<SV("parameters"), params.v>>>> ELSE <<>>))
      value == NodeBuffer(algorithm.s, Tail(certificate.signature))
  IN IF certificate.signature[1] # 0 THEN Ok(s, Undefined) ELSE NodeRecord(value.s, <<<<SV("algorithm"), Val(algorithm)>>, <<SV("value"), value.v>>>>)
NodeCertificateFingerprint(certificate, name) == LET digits == WebUpper(NodeTextOf(DigestOf(name, certificate.der), NodeHex)) IN Str(JoinUnits([i \in 1..(Len(digits) \div 2) |-> SubSeq(digits, 2 * i - 1, 2 * i)], <<58>>))
NodeCertificateSerial(certificate) ==
  LET number == NodeSignedOf(certificate.serial) IN Str((IF number.isNegative THEN N("-") ELSE <<>>) \o (IF number.number = <<>> THEN N("0") ELSE WebUpper(NodeTextOf(BigTo(number.number, BigSize(number.number)), NodeHex))))
\* The text of the alternative name, Absent without one or Empty for a damaged one.
NodeCertificateAltName(certificate) ==
  LET found == SelectSeq(certificate.extensions, LAMBDA extension : extension.oid = NodeOidAltName)
      items == DerItems(found[1].value)
      names == NodeReadGenerals(DerItems(items[1].body))
  IN IF found = <<>> THEN Absent ELSE IF ~DerHas(items, <<48>>) THEN Empty ELSE IF Len(items) # 1 \/ names \in {Empty, <<>>} THEN Empty ELSE JoinUnits([i \in DOMAIN names |-> NodeGeneralText(names[i])], N(", "))
NodeCertificateAccess(certificate) ==
  LET found == SelectSeq(certificate.extensions, LAMBDA extension : extension.oid = NodeOidAccess)
      items == DerItems(found[1].value)
      rows == DerItems(items[1].body)
      parts == [i \in DOMAIN rows |-> DerItems(rows[i].body)]
      names == [i \in DOMAIN rows |-> NodeReadGeneral(parts[i][2])]
      isRead == IF found = <<>> THEN FALSE ELSE IF ~DerHas(items, <<48>>) THEN FALSE ELSE IF rows \in {Empty, <<>>} THEN FALSE ELSE \A i \in DOMAIN rows : IF ~DerHas(parts[i], <<6>>) THEN FALSE ELSE IF Len(parts[i]) # 2 THEN FALSE ELSE names[i] # Empty
  IN IF ~isRead THEN Absent ELSE JoinUnits([i \in DOMAIN rows |-> NodeObjectName(parts[i][1].body, TRUE) \o N(" - ") \o NodeGeneralText(names[i])], <<10>>)
NodeCertificateUsage(s, certificate) == LET purposes == NodePurposes(certificate) IN IF purposes \in {Absent, Empty} THEN Ok(s, Undefined) ELSE CreateArrayFromList(s, [i \in DOMAIN purposes |-> Str(NodeDotted(purposes[i]))] @@ <<>>)
NodeCertificateDate(s, item) == LET read == NodeReadTime(item) IN LET made == Alloc(s, MakeObject(Intrinsic(s, "DatePrototype"), "date", [data |-> Num(IF read = Empty THEN NaN ELSE read.time)])) IN Ok(made.s, made.v)
NodeCertificateIsAuthority(certificate) == LET marks == NodeCertificateMarks(certificate) IN ~marks.isDamaged /\ marks.isAuthority /\ NodeUsageHas(marks, 4)
NodeOrUndefined(units) == IF units = Absent THEN Undefined ELSE Str(NodeTextOf(units, NodeUtf8))
\* A name as the older object has it: one property for each kind of entry, with a list where there are more.
NodeLegacyName(s, entries) ==
  LET shown == SelectSeq(entries, LAMBDA entry : NodeNameIsText(entry.tag))
      Key(entry) == NodeObjectName(entry.oid, FALSE)
      Value(entry) == Str(NodeTextOf(NodeNameUtf8(entry.tag, entry.octets), NodeUtf8))
      firsts == SelectSeq([i \in DOMAIN shown |-> i], LAMBDA i : \A j \in 1..(i - 1) : Key(shown[j]) # Key(shown[i]))
      Step(got, i) ==
        LET same == SelectSeq(shown, LAMBDA entry : Key(entry) = Key(shown[i]))
            list == CreateArrayFromList(got.s, [j \in DOMAIN same |-> Value(same[j])])
        IN IF Len(same) = 1 THEN [got EXCEPT !.pairs = Append(@, <<Str(Key(shown[i])), Value(shown[i])>>)] ELSE [s |-> list.s, pairs |-> Append(got.pairs, <<Str(Key(shown[i])), Val(list)>>)]
      all == WebFold(Step, [s |-> s, pairs |-> <<>>], firsts)
  IN NodeBare(all.s, all.pairs)
NodeNistNames == <<<<N("prime192v1"), N("P-192")>>, <<N("secp224r1"), N("P-224")>>, <<N("prime256v1"), N("P-256")>>, <<N("secp384r1"), N("P-384")>>, <<N("secp521r1"), N("P-521")>>>>
NodeCertificateLegacy(s, certificate) ==
  LET subject == NodeLegacyName(s, certificate.subject)
      issuer == NodeLegacyName(subject.s, certificate.issuer)
      key == NodeCertifiedKey(certificate)
      isRsa == IF key = Empty THEN FALSE ELSE NodeKeyIsRsa(key.name)
      isCurve == IF key = Empty THEN FALSE ELSE NodeKeyIsCurve(key.name)
      info == DerPublic(certificate.info)
      \* OpenSSL writes a key of RSA-PSS as one of RSA that has parameters.
      point == NodeBuffer(issuer.s, IF isRsa THEN DerPublicOf(NodeKeyRow("RSA")[3], IF key.name = "RSA" THEN DerNull ELSE NodeWritePss(key.pss, FALSE), NodeWriteBits(key)) ELSE IF isCurve THEN info.key ELSE <<>>)
      usage == NodeCertificateUsage(point.s, certificate)
      raw == NodeBuffer(usage.s, certificate.der)
      names == NodeCertificateAltName(certificate)
      nist == IF isCurve THEN SelectSeq(NodeNistNames, LAMBDA row : row[1] = key.curve) ELSE <<>>
  IN NodeRecord(raw.s,
       <<<<SV("subject"), Val(subject)>>, <<SV("issuer"), Val(issuer)>>, <<SV("subjectaltname"), IF names = Empty THEN SV("DNS:") ELSE NodeOrUndefined(names)>>, <<SV("infoAccess"), NodeOrUndefined(NodeCertificateAccess(certificate))>>,
         <<SV("ca"), Bool(NodeCertificateIsAuthority(certificate))>>, <<SV("modulus"), IF isRsa THEN Str(NodeHexNumber(key.n)) ELSE Undefined>>, <<SV("exponent"), IF isRsa THEN Str(N("0x") \o NodeHexNumber(key.e)) ELSE Undefined>>,
         <<SV("pubkey"), IF isRsa \/ isCurve THEN point.v ELSE Undefined>>, <<SV("bits"), IF isRsa THEN IntV(BNBitLength(key.n)) ELSE IF isCurve THEN IntV(NodeCurveOf(key.curve).order.bits) ELSE Undefined>>,
         <<SV("valid_from"), Str(NodeTimeText(certificate.times[1]))>>, <<SV("valid_to"), Str(NodeTimeText(certificate.times[2]))>>, <<SV("fingerprint"), NodeCertificateFingerprint(certificate, "SHA-1")>>,
         <<SV("fingerprint256"), NodeCertificateFingerprint(certificate, "SHA-256")>>, <<SV("fingerprint512"), NodeCertificateFingerprint(certificate, "SHA-512")>>, <<SV("ext_key_usage"), Val(usage)>>,
         <<SV("serialNumber"), NodeCertificateSerial(certificate)>>, <<SV("raw"), raw.v>>, <<SV("asn1Curve"), IF isCurve THEN Str(key.curve) ELSE Undefined>>, <<SV("nistCurve"), IF nist = <<>> THEN Undefined ELSE Str(nist[1][2])>>>>)
NodeCertificateMatch(s, certificate, kind, a) ==
  LET octets == IF kind = 135 THEN NodeCertificateAddress(a[1].value) ELSE NodeBytesOf(a[1].value, NodeUtf8)
      isBad == IF kind = 135 THEN octets = Empty ELSE \E i \in DOMAIN octets : octets[i] = 0 /\ (i < Len(octets) \/ i = 1)
      subject == IF kind # 135 /\ Len(octets) > 1 THEN (IF octets[Len(octets)] = 0 THEN SubSeq(octets, 1, Len(octets) - 1) ELSE octets) ELSE octets
      found == NodeCertifies(certificate, kind, subject, NodeInt(a[2]))
  IN IF isBad THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_VALUE"), N("Invalid name")) ELSE IF found = Empty THEN NodeThrowFailed(s, N("Crypto operation failed")) ELSE IF found = Absent THEN Ok(s, Undefined)
     ELSE Ok(s, IF kind = 130 THEN Str(found) ELSE a[1])
\* The octets of an address of the Internet, or Empty.
NodeCertificateAddress(units) ==
  LET four == NodeReadIp4(units)
      six == NodeReadIp6(units)
  IN IF units = <<>> \/ {0, 37} \cap Range(units) # {} THEN Empty ELSE IF four # Absent THEN four.pieces ELSE IF six # Absent THEN ConcatMap(six.pieces, LAMBDA piece : <<piece \div 256, piece % 256>>) ELSE Empty
WebNodeCertificateBuiltin(s, f, m, this, a, nt) ==
  LET certificate == NodeReadCertificate(Slots(s, this).certificate[1])
      key == NodeCertifiedKey(certificate)
      names == NodeCertificateAltName(certificate)
      row == NodeObjectKey(DerItems(certificate.algorithm)[1].body)
      Octets(octets) == LET made == NodeBuffer(s, octets) IN Ok(made.s, made.v)
      handle == NodeKeyHandle(s, [type |-> NodeKeyPublic, key |-> key])
  IN IF ~NodeHasSlot(s, this, "certificate") THEN ThrowMessage(s, "TypeError", N("Illegal invocation"))
     ELSE CASE m = "subject" -> NodeCertificateUnits(s, NodeNameText(certificate.subject, FALSE))
       [] m = "issuer" -> NodeCertificateUnits(s, NodeNameText(certificate.issuer, FALSE))
       [] m = "subjectAltName" -> (IF names = Empty THEN NodeThrowFailed(s, N("Failed to format subject alternative name")) ELSE Ok(s, NodeOrUndefined(names)))
       [] m = "infoAccess" -> Ok(s, NodeOrUndefined(NodeCertificateAccess(certificate)))
       [] m = "validFrom" -> Ok(s, Str(NodeTimeText(certificate.times[1])))
       [] m = "validTo" -> Ok(s, Str(NodeTimeText(certificate.times[2])))
       [] m = "validFromDate" -> NodeCertificateDate(s, certificate.times[1])
       [] m = "validToDate" -> NodeCertificateDate(s, certificate.times[2])
       [] m = "signatureAlgorithm" -> Ok(s, IF row \in DOMAIN NodeObjectNames THEN Str(NodeObjectName(DerItems(certificate.algorithm)[1].body, TRUE)) ELSE Undefined)
       [] m = "signatureAlgorithmOid" -> Ok(s, Str(NodeDotted(DerItems(certificate.algorithm)[1].body)))
       [] m = "fingerprint" -> Ok(s, NodeCertificateFingerprint(certificate, "SHA-1"))
       [] m = "fingerprint256" -> Ok(s, NodeCertificateFingerprint(certificate, "SHA-256"))
       [] m = "fingerprint512" -> Ok(s, NodeCertificateFingerprint(certificate, "SHA-512"))
       [] m = "keyUsage" -> NodeCertificateUsage(s, certificate)
       [] m = "serialNumber" -> Ok(s, NodeCertificateSerial(certificate))
       [] m = "pem" -> Ok(s, Str(NodePemWrite(N("CERTIFICATE"), <<>>, certificate.der)))
       [] m = "raw" -> Octets(certificate.der)
       [] m = "version" -> Ok(s, IF certificate.version.isNegative \/ BNCompare(certificate.version.number, <<2>>) > 0 THEN Undefined ELSE IntV(BNToInt(certificate.version.number) + 1))
       [] m = "subjectName" -> NodeCertificateName(s, certificate.subject, certificate.subjectBody)
       [] m = "issuerName" -> NodeCertificateName(s, certificate.issuer, certificate.issuerBody)
       [] m = "extensions" -> NodeCertificateExtensions(s, certificate)
       [] m = "tbs" -> Octets(certificate.tbs)
       [] m = "signature" -> NodeCertificateSignature(s, certificate)
       [] m = "publicKey" -> (IF key = Empty THEN NodeThrowSsl(s, NodeSslEvp(N("03000072"), N("decode error")), <<>>) ELSE Ok(handle.s, handle.v))
       [] m = "checkCA" -> Ok(s, Bool(NodeCertificateIsAuthority(certificate)))
       [] m = "checkHost" -> NodeCertificateMatch(s, certificate, 130, a)
       [] m = "checkEmail" -> NodeCertificateMatch(s, certificate, 129, a)
       [] m = "checkIP" -> NodeCertificateMatch(s, certificate, 135, a)
       [] m = "checkIssued" -> Ok(s, Bool(NodeHasIssued(NodeReadCertificate(Slots(s, a[1]).certificate[1]), certificate)))
       [] m = "checkPrivateKey" -> Ok(s, Bool(IF key = Empty THEN FALSE ELSE NodeKeyIsSame(key, Slots(s, a[1]).key)))
       [] m = "verify" -> Ok(s, Bool(NodeIsCertified(certificate, Slots(s, a[1]).key)))
       [] m = "toLegacy" -> NodeCertificateLegacy(s, certificate)
       [] OTHER -> Ok(s, IF Slots(s, this).issuer = Absent THEN Undefined ELSE Slots(s, this).issuer)
\* The receiver's certificate of a message.
NodeReceiveCertificate(s, record) ==
  LET loaded == Call(s, NodeState(s).loaders[2], Undefined, <<SV("internal/crypto/x509")>>)
      handle == NodeNewCertificate(loaded.s, record.chain)
      class == NodeKept(handle.s, "certificateInner")
  IN IF IsAbrupt(loaded) THEN loaded ELSE Construct(handle.s, class, <<Val(handle)>>, class)
