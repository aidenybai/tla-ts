\* The cares_wrap binding (cares_wrap.cc). The host knows its own names only, and no name server answers.
NodeBases_cares_wrap_GetAddrInfoReqWrap == <<"Async">>
Node_cares_wrap_GetAddrInfoReqWrap_new(s, nt, a) == NodeLazyWrap(s, nt)
NodeBases_cares_wrap_GetNameInfoReqWrap == <<"Async">>
Node_cares_wrap_GetNameInfoReqWrap_new(s, nt, a) == NodeLazyWrap(s, nt)
NodeBases_cares_wrap_QueryReqWrap == <<"Async">>
Node_cares_wrap_QueryReqWrap_new(s, nt, a) == NodeLazyWrap(s, nt)
NodeStartLookup(s, request, provider, args) ==
  LET s1 == NodeAsyncInit(SetSlots(s, request, [provider |-> provider]), request, request)
  IN Ok(NodeLater(NodeRequestCount(s1, 1), 0, [kind |-> "lookup", request |-> request, args |-> args]), IntV(0))
Node_cares_wrap_getaddrinfo(s, this, a) ==
  LET name == WebDomainToAscii(WebLower(a[2].value))
      family == NodeInt(a[3])
      order == NodeInt(a[5])
      literal == IF name = Absent THEN Absent ELSE NodeReadIp(name)
      known == IF literal # Absent THEN <<literal>> ELSE IF name \in {N("localhost"), N("localhost.")} THEN IF order = 1 THEN <<NodeLoop4, NodeLoop6>> ELSE <<NodeLoop6, NodeLoop4>> ELSE <<>>
      found == SelectSeq(known, LAMBDA address : family \in {0, address.family})
      list == CreateArrayFromList(s, [i \in DOMAIN found |-> Str(NodeIpText(found[i]))])
  IN IF found = <<>> THEN NodeStartLookup(s, a[1], N("GETADDRINFOREQWRAP"), <<NodeErrno("EAI_NONAME"), Null>>) ELSE NodeStartLookup(list.s, a[1], N("GETADDRINFOREQWRAP"), <<IntV(0), Val(list)>>)
NodeServices ==
  <<<<7, "echo">>, <<9, "discard">>, <<20, "ftp-data">>, <<21, "ftp">>, <<22, "ssh">>, <<23, "telnet">>, <<25, "smtp">>, <<53, "domain">>, <<80, "http">>, <<110, "pop3">>, <<123, "ntp">>, <<143, "imap">>, <<443, "https">>, <<993, "imaps">>, <<8080, "http-alt">>>>
Node_cares_wrap_getnameinfo(s, this, a) ==
  LET address == NodeUnmapped(NodeReadIp(a[2].value))
      known == SelectSeq(NodeServices, LAMBDA pair : pair[1] = NodeInt(a[3]))
      service == IF known = <<>> THEN Str(NumToString(a[3].value)) ELSE Str(NodeServiceText(known[1][2]))
  IN NodeStartLookup(s, a[1], N("GETNAMEINFOREQWRAP"), IF address \in {NodeLoop4, NodeLoop6} THEN <<IntV(0), SV("localhost"), service>> ELSE <<NodeErrno("EAI_NONAME"), Null, Null>>)
NodeServiceText(name) ==
  CASE name = "echo" -> N("echo") [] name = "discard" -> N("discard") [] name = "ftp-data" -> N("ftp-data") [] name = "ftp" -> N("ftp") [] name = "ssh" -> N("ssh") [] name = "telnet" -> N("telnet")
    [] name = "smtp" -> N("smtp") [] name = "domain" -> N("domain") [] name = "http" -> N("http") [] name = "pop3" -> N("pop3") [] name = "ntp" -> N("ntp") [] name = "imap" -> N("imap")
    [] name = "https" -> N("https") [] name = "imaps" -> N("imaps") [] name = "http-alt" -> N("http-alt")
Node_cares_wrap_canonicalizeIP(s, this, a) ==
  LET text == ToStr(s, a[1])
      address == NodeReadIp(Val(text).value)
  IN IF IsAbrupt(text) THEN text ELSE Ok(text.s, IF address = Absent THEN Undefined ELSE Str(NodeIpText(address)))
Node_cares_wrap_convertIpv6StringToBuffer(s, this, a) ==
  LET address == NodeReadIp6(a[1].value)
      error == NodePlainError(s, "Error", N("Invalid IPv6 address"))
      made == NodeBuffer(s, [i \in 1 .. 16 |-> LET piece == address.pieces[(i + 1) \div 2] IN IF i % 2 = 1 THEN piece \div 256 ELSE piece % 256])
  IN IF address = Absent THEN ThrowValue(error.s, error.v) ELSE Ok(made.s, made.v)
NodeResolverTexts ==
  <<N("Successful completion"), N("DNS server returned answer with no data"), N("DNS server claims query was misformatted"), N("DNS server returned general failure"), N("Domain name not found"),
    N("DNS server does not implement requested operation"), N("DNS server refused query"), N("Misformatted DNS query"), N("Misformatted domain name"), N("Unsupported address family"), N("Misformatted DNS reply"),
    N("Could not contact DNS servers"), N("Timeout while contacting DNS servers"), N("End of file"), N("Error reading file"), N("Out of memory"), N("Channel is being destroyed"), N("Misformatted string"),
    N("Illegal flags specified"), N("Given hostname is not numeric"), N("Illegal hints flags specified"), N("c-ares library initialization not yet performed"), N("Error loading iphlpapi.dll"),
    N("Could not find GetNetworkParams function"), N("DNS query cancelled"), N("Invalid service name or number"), N("No DNS servers were configured")>>
Node_cares_wrap_strerror(s, this, a) ==
  LET code == NodeInt(a[1]) IN Ok(s, Str(IF code = 0 - 1000 THEN N("There are pending queries.") ELSE IF code \in 0 .. 26 THEN NodeResolverTexts[code + 1] ELSE N("unknown")))
NodeBases_cares_wrap_ChannelWrap == <<"Async">>
Node_cares_wrap_ChannelWrap_new(s, nt, a) == NodeWrap(s, nt, N("DNSCHANNEL"), [servers |-> <<[address |-> NodeLoop4, port |-> 53]>>])
Node_cares_wrap_ChannelWrap_getServers(s, this, a) ==
  LET made == NodePairs(s, [i \in DOMAIN Slots(s, this).servers |-> LET server == Slots(s, this).servers[i] IN <<Str(NodeIpText(server.address)), IntV(server.port)>>]) IN Ok(made.s, made.v)
Node_cares_wrap_ChannelWrap_setServers(s, this, a) ==
  LET list == Val(CreateListFromArrayLike(s, a[1], "all"))
      Server(v) == LET parts == Val(CreateListFromArrayLike(s, v, "all")) IN [address |-> IF NodeInt(parts[1]) = 4 THEN NodeReadIp4(parts[2].value) ELSE NodeReadIp6(parts[2].value), port |-> NodeInt(parts[3])]
      servers == [i \in DOMAIN list |-> Server(list[i])]
  IN IF \E i \in DOMAIN servers : servers[i].address = Absent THEN Ok(s, IntV(17)) ELSE Ok(SetSlots(s, this, [servers |-> servers]), IntV(0))
Node_cares_wrap_ChannelWrap_setLocalAddress(s, this, a) ==
  LET first == NodeReadIp(a[1].value)
      second == IF Arg(a, 2) = Undefined THEN Absent ELSE NodeReadIp(a[2].value)
      Refuse(text) == NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_VALUE"), text)
  IN IF first = Absent THEN Refuse(N("Invalid IP address.")) ELSE IF Arg(a, 2) = Undefined THEN Ok(s, Undefined) ELSE IF second = Absent THEN Refuse(N("Invalid IP address."))
     ELSE IF first.family # second.family THEN Ok(s, Undefined) ELSE Refuse(IF first.family = 4 THEN N("Cannot specify two IPv4 addresses.") ELSE N("Cannot specify two IPv6 addresses."))
Node_cares_wrap_ChannelWrap_cancel(s, this, a) == Ok(s, Undefined)
