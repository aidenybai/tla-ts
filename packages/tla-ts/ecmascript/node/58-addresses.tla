\* The block_list binding (node_sockaddr.cc). The state's lists has the rules of each list, [addresses, subnets, ranges], which its clones share.
Node_block_list_SocketAddress_new(s, nt, a) ==
  LET family == NodeInt(a[3])
      address == IF family = 2 THEN NodeReadIp4(a[1].value) ELSE NodeReadIp6(a[1].value)
  IN IF address = Absent THEN NodeThrow(s, "Error", N("ERR_INVALID_ADDRESS"), N("Invalid socket address"))
     ELSE OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [isHosted |-> TRUE, mode |-> 2, end |-> [address |-> address, port |-> NodeInt(a[2])], flow |-> a[4]])
NodeAddressOf(s, v) == Slots(s, v).end.address
Node_block_list_SocketAddress_detail(s, this, a) ==
  LET slots == Slots(s, this)
      pairs == <<<<N("address"), Str(NodeIpText(slots.end.address))>>, <<N("port"), IntV(slots.end.port)>>, <<N("family"), IntV(IF slots.end.address.family = 4 THEN 2 ELSE 30)>>, <<N("flowlabel"), slots.flow>>>>
  IN Ok(NodeGive(s, a[1], pairs), a[1])
Node_block_list_SocketAddress_flowlabel(s, this, a) == Ok(s, Slots(s, this).flow)
Node_block_list_SocketAddress_legacyDetail(s, this, a) ==
  LET made == NodeRecord(s, <<>>) IN Ok(NodeFillAddress(made.s, Val(made), Slots(s, this).end), Val(made))
\* The receiver's handle of a message's block list or socket address.
NodeShareHandle(s, slots) ==
  IF "entries" \in DOMAIN slots THEN NodeBlobHandle(s, slots.entries) ELSE NodeShareObject(s, slots)
NodeShareObject(s, slots) ==
  LET class == IF "rules" \in DOMAIN slots THEN SV("BlockList") ELSE IF "end" \in DOMAIN slots THEN SV("SocketAddress") ELSE NodeStop(N("messaging"), "a message with a key")
      binding == Call(s, NodeState(s).loaders[1], Undefined, <<SV("block_list")>>)
      f == Get(binding.s, Val(binding), class)
  IN IF IsAbrupt(binding) THEN binding ELSE IF IsAbrupt(f) THEN f ELSE OrdinaryCreateFromConstructor(f.s, Val(f), "ObjectPrototype", "ordinary", slots)

NodeNoRules == [addresses |-> <<>>, subnets |-> <<>>, ranges |-> <<>>]
Node_block_list_BlockList_new(s, nt, a) ==
  LET made == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [isHosted |-> TRUE, mode |-> 2, rules |-> Len(NodeState(s).lists) + 1])
  IN IF IsAbrupt(made) THEN made ELSE Ok(SetNode(made.s, [lists |-> Append(NodeState(s).lists, NodeNoRules)]), Val(made))
NodeRules(s, v) == NodeState(s).lists[Slots(s, v).rules]
NodeSetRules(s, v, rules) == SetNode(s, [lists |-> [NodeState(s).lists EXCEPT ![Slots(s, v).rules] = rules]])
NodeWide(address) == IF address.family = 4 THEN NodeMapped(address).pieces ELSE address.pieces
NodeAddRule(rules, address) == IF \E one \in Range(rules) : NodeWide(one) = NodeWide(address) THEN rules ELSE <<address>> \o rules
Node_block_list_BlockList_addAddress(s, this, a) ==
  Ok(NodeSetRules(s, this, [NodeRules(s, this) EXCEPT !.addresses = NodeAddRule(@, NodeAddressOf(s, a[1]))]), True)
Node_block_list_BlockList_addAddresses(s, this, a) ==
  LET list == Val(CreateListFromArrayLike(s, a[1], "all")) IN
  Ok(NodeSetRules(s, this, [NodeRules(s, this) EXCEPT !.addresses = WebFold(LAMBDA rules, v : NodeAddRule(rules, NodeAddressOf(s, v)), @, list)]), True)
\* The order of two addresses, or Absent where one is an IPv6 address that no IPv4 address stands for and the other an IPv4 one.
NodeAddressOrder(first, second) ==
  LET left == NodeWide(first)
      right == NodeWide(second)
  IN IF first.family # second.family /\ ~(NodeIsMapped(left) /\ NodeIsMapped(right)) THEN Absent ELSE IF left = right THEN 0 ELSE IF LexLess(left, right) THEN 0 - 1 ELSE 1
Node_block_list_BlockList_addRange(s, this, a) ==
  LET start == NodeAddressOf(s, a[1])
      end == NodeAddressOf(s, a[2])
  IN IF NodeAddressOrder(start, end) = 1 THEN Ok(s, False) ELSE Ok(NodeSetRules(s, this, [NodeRules(s, this) EXCEPT !.ranges = <<[start |-> start, end |-> end]>> \o @]), True)
Node_block_list_BlockList_addSubnet(s, this, a) ==
  Ok(NodeSetRules(s, this, [NodeRules(s, this) EXCEPT !.subnets = <<[network |-> NodeAddressOf(s, a[1]), prefix |-> NodeInt(a[2])]>> \o @]), True)
Node_block_list_BlockList_removeAddress(s, this, a) ==
  Ok(NodeSetRules(s, this, [NodeRules(s, this) EXCEPT !.addresses = SelectSeq(@, LAMBDA one : NodeWide(one) # NodeWide(NodeAddressOf(s, a[1])))]), Undefined)
NodeWithout(list, item) == LET at == {i \in DOMAIN list : list[i] = item} IN IF at = {} THEN list ELSE LET i == CHOOSE i \in at : \A other \in at : i <= other IN SubSeq(list, 1, i - 1) \o SubSeq(list, i + 1, Len(list))
Node_block_list_BlockList_removeRange(s, this, a) ==
  Ok(NodeSetRules(s, this, [NodeRules(s, this) EXCEPT !.ranges = NodeWithout(@, [start |-> NodeAddressOf(s, a[1]), end |-> NodeAddressOf(s, a[2])])]), Undefined)
Node_block_list_BlockList_removeSubnet(s, this, a) ==
  Ok(NodeSetRules(s, this, [NodeRules(s, this) EXCEPT !.subnets = NodeWithout(@, [network |-> NodeAddressOf(s, a[1]), prefix |-> NodeInt(a[2])])]), Undefined)
NodeIsBelow(address, network, prefix) ==
  LET left == NodeWide(address)
      right == NodeWide(network)
      bits == IF network.family = 4 THEN prefix + 96 ELSE prefix
      whole == bits \div 16
      rest == bits % 16
  IN SubSeq(left, 1, whole) = SubSeq(right, 1, whole) /\ (rest = 0 \/ (IF rest = 0 THEN TRUE ELSE left[whole + 1] \div 2 ^ (16 - rest) = right[whole + 1] \div 2 ^ (16 - rest)))
NodeIsBlocked(rules, address) ==
  \/ \E one \in Range(rules.addresses) : NodeWide(one) = NodeWide(address)
  \/ \E one \in Range(rules.subnets) : NodeIsBelow(address, one.network, one.prefix)
  \/ \E one \in Range(rules.ranges) : NodeAddressOrder(address, one.start) \in {0, 1} /\ NodeAddressOrder(address, one.end) \in {0 - 1, 0}
Node_block_list_BlockList_check(s, this, a) == Ok(s, Bool(NodeIsBlocked(NodeRules(s, this), NodeAddressOf(s, a[1]))))
Node_block_list_BlockList_checkString(s, this, a) ==
  LET address == IF NodeInt(a[2]) = 2 THEN NodeReadIp4(a[1].value) ELSE NodeReadIp6(a[1].value) IN Ok(s, IF address = Absent THEN False ELSE Bool(NodeIsBlocked(NodeRules(s, this), address)))
NodeFamilyText(address) == (IF address.family = 4 THEN N("IPv4 ") ELSE N("IPv6 ")) \o NodeIpText(address)
Node_block_list_BlockList_getRules(s, this, a) ==
  LET rules == NodeRules(s, this)
      texts == [i \in DOMAIN rules.addresses |-> N("Address: ") \o NodeFamilyText(rules.addresses[i])]
               \o [i \in DOMAIN rules.subnets |-> N("Subnet: ") \o NodeFamilyText(rules.subnets[i].network) \o <<47>> \o NumToString(NumFromInt(rules.subnets[i].prefix))]
               \o [i \in DOMAIN rules.ranges |-> N("Range: ") \o NodeFamilyText(rules.ranges[i].start) \o <<45>> \o NodeIpText(rules.ranges[i].end)]
  IN CreateArrayFromList(s, [i \in DOMAIN texts |-> Str(texts[i])])
Node_block_list_BlockList_getSize(s, this, a) == LET rules == NodeRules(s, this) IN Ok(s, IntV(Len(rules.addresses) + Len(rules.subnets) + Len(rules.ranges)))
Node_block_list_BlockList_clear(s, this, a) == Ok(NodeSetRules(s, this, NodeNoRules), Undefined)

\* The udp_wrap binding (udp_wrap.cc). A datagram arrives as [from, bytes] in the inbox of the socket at its address.
NodeBases_udp_wrap_SendWrap == <<"Async">>
Node_udp_wrap_SendWrap_new(s, nt, a) == NodeLazyWrap(s, nt)
NodeBases_udp_wrap_UDP == <<"Handle", "Async">>
Node_udp_wrap_UDP_new(s, nt, a) ==
  NodeHandle(s, nt, N("UDPWRAP"), [transport |-> "udp", received |-> 786896, sent |-> 9216, groups |-> {}] @@ NodeStreamStart)
Node_udp_wrap_UDP_fd_get(s, this) == Ok(s, IntV(IF Slots(s, this).socket = 0 \/ Slots(s, this).handle # "open" THEN 0 - 1 ELSE NodeSocketFds + Slots(s, this).socket))
Node_udp_wrap_UDP_open(s, this, a) ==
  LET n == NodeSocketOf(s, NodeInt(a[1])) IN IF Slots(s, this).handle # "open" \/ n = 0 THEN Ok(s, NodeErrno("EBADF")) ELSE Ok(NodeHoldSocket(s, n, this), IntV(0))
Node_udp_wrap_UDP_close(s, this, a) == NodeHandle_close(IF Slots(s, this).handle = "open" THEN NodeReleaseSocket(s, this, FALSE) ELSE s, this, a)
Node_udp_wrap_UDP_recvStart(s, this, a) ==
  LET slots == Slots(s, this)
      opened == IF slots.socket = 0 THEN NodeBindUdp(s, this, NodeAny4, 0, 0).s ELSE s
      s1 == NodeSetActive(SetSlots(opened, this, [isReading |-> TRUE]), this)
  IN IF slots.handle # "open" THEN Ok(s, NodeErrno("EBADF")) ELSE Ok(IF NodeHasNews(s1, this) THEN NodePollStream(s1, this) ELSE s1, IntV(0))
Node_udp_wrap_UDP_recvStop(s, this, a) ==
  IF Slots(s, this).handle # "open" THEN Ok(s, NodeErrno("EBADF")) ELSE Ok(NodeSetActive(SetSlots(s, this, [isReading |-> FALSE]), this), IntV(0))
NodeBindUdp(s, v, address, port, flags) ==
  LET slots == Slots(s, v)
      isFree == (flags \div 4) % 2 = 1
      opened == IF slots.socket = 0 THEN NodeOpenSocket(s, v, [kind |-> "udp"]) ELSE s
      chosen == IF port = 0 THEN NodeFreePort(s, "udp") ELSE port
      local == [address |-> address, port |-> chosen]
      sockets == NodeState(s).sockets
      isTaken == \E i \in DOMAIN sockets : sockets[i].kind = "udp" /\ sockets[i].local = local /\ ~(isFree /\ sockets[i].isFree)
      isJoined == address.family = 6 /\ flags % 2 = 0
  IN IF address = Absent THEN Ok(s, NodeErrno("EINVAL")) ELSE IF flags % 2 = 1 /\ address.family = 4 THEN Ok(s, NodeErrno("EINVAL"))
     ELSE IF (flags \div 64) % 2 = 1 THEN Ok(opened, NodeErrno("ENOTSUP")) ELSE IF NodeSocketAt(opened, Slots(opened, v).socket).local # Absent THEN Ok(s, NodeErrno("EINVAL"))
     ELSE IF ~NodeIsOurs(address) /\ ~NodeIsGroup(address) THEN Ok(opened, NodeErrno("EADDRNOTAVAIL")) ELSE IF isTaken THEN Ok(opened, NodeErrno("EADDRINUSE"))
     ELSE Ok(NodeSetSocket(opened, Slots(opened, v).socket, [local |-> local, isShared |-> isJoined, isFree |-> isFree]), IntV(0))
NodeIsGroup(address) == LET p == address.pieces IN IF address.family = 4 THEN p[1] \in 224 .. 239 ELSE p[1] >= 65280
NodeGivenIp(s, v, family) == IF family = 4 THEN NodeReadIp4(ToStr(s, v).c.value.value) ELSE NodeReadIp6(ToStr(s, v).c.value.value)
Node_udp_wrap_UDP_bind(s, this, a) == IF Slots(s, this).handle # "open" THEN Ok(s, NodeErrno("EBADF")) ELSE NodeBindUdp(s, this, NodeGivenIp(s, a[1], 4), NodeInt(a[2]), NodeInt(a[3]))
Node_udp_wrap_UDP_bind6(s, this, a) == IF Slots(s, this).handle # "open" THEN Ok(s, NodeErrno("EBADF")) ELSE NodeBindUdp(s, this, NodeGivenIp(s, a[1], 6), NodeInt(a[2]), NodeInt(a[3]))
NodeConnectUdp(s, v, address, port) ==
  LET bound == IF Slots(s, v).socket = 0 THEN NodeBindUdp(s, v, IF address.family = 4 THEN NodeAny4 ELSE NodeAny6, 0, 0).s ELSE s
      n == Slots(bound, v).socket
      local == NodeSocketAt(bound, n).local
      peer == IF address = NodeAny4 THEN NodeLoop4 ELSE IF address = NodeAny6 THEN NodeLoop6 ELSE address
  IN IF address = Absent THEN Ok(s, NodeErrno("EINVAL")) ELSE IF NodeSocketAt(bound, n).remote # Absent THEN Ok(s, NodeErrno("EISCONN")) ELSE IF ~NodeIsOurs(address) THEN Ok(bound, NodeErrno("ENETUNREACH"))
     ELSE IF port = 0 THEN Ok(bound, NodeErrno("EADDRNOTAVAIL"))
     ELSE Ok(NodeSetSocket(bound, n, [remote |-> [address |-> peer, port |-> port], local |-> IF local.address \in {NodeAny4, NodeAny6} THEN [local EXCEPT !.address = peer] ELSE local]), IntV(0))
Node_udp_wrap_UDP_connect(s, this, a) == IF Slots(s, this).handle # "open" THEN Ok(s, NodeErrno("EBADF")) ELSE NodeConnectUdp(s, this, NodeGivenIp(s, a[1], 4), NodeInt(a[2]))
Node_udp_wrap_UDP_connect6(s, this, a) == IF Slots(s, this).handle # "open" THEN Ok(s, NodeErrno("EBADF")) ELSE NodeConnectUdp(s, this, NodeGivenIp(s, a[1], 6), NodeInt(a[2]))
Node_udp_wrap_UDP_disconnect(s, this, a) ==
  LET n == Slots(s, this).socket IN IF n = 0 THEN Ok(s, NodeErrno("ENOTCONN")) ELSE IF NodeSocketAt(s, n).remote = Absent THEN Ok(s, NodeErrno("ENOTCONN")) ELSE Ok(NodeSetSocket(s, n, [remote |-> Absent]), IntV(0))
Node_udp_wrap_UDP_getsockname(s, this, a) == NodeTellAddress(s, this, a, LAMBDA socket : socket.local, "")
Node_udp_wrap_UDP_getpeername(s, this, a) == NodeTellAddress(s, this, a, LAMBDA socket : socket.remote, "ENOTCONN")
\* The sockets that get a datagram for an address: those of a group, or the last one at the address or at any address.
NodeUdpAt(s, address, port, from) ==
  LET sockets == NodeState(s).sockets
      plain == NodeUnmapped(address)
      IsAt(i, wanted) == IF sockets[i].kind # "udp" \/ sockets[i].local = Absent THEN FALSE
                         ELSE sockets[i].local = [address |-> wanted, port |-> port] /\ (IF sockets[i].remote = Absent THEN TRUE ELSE NodeUnmapped(sockets[i].remote.address) = from.address /\ sockets[i].remote.port = from.port)
      IsMember(i) == IF sockets[i].kind # "udp" \/ sockets[i].local = Absent \/ sockets[i].owner = Absent THEN FALSE ELSE sockets[i].local.port = port /\ plain \in Slots(s, sockets[i].owner).groups
      Of(wanted) == {i \in DOMAIN sockets : IsAt(i, wanted)}
      Latest(found) == {CHOOSE i \in found : \A other \in found : i >= other}
      any == IF plain.family = 6 THEN Of(NodeAny6) ELSE IF Of(NodeAny4) # {} THEN Of(NodeAny4) ELSE {i \in Of(NodeAny6) : sockets[i].isShared}
  IN IF NodeIsGroup(plain) THEN {i \in DOMAIN sockets : IsMember(i)} ELSE IF Of(address) # {} THEN Latest(Of(address)) ELSE IF Of(plain) # {} THEN Latest(Of(plain)) ELSE IF any # {} THEN Latest(any) ELSE {}
NodeSendUdp(s, v, given, end) ==
  LET chunks == Val(CreateListFromArrayLike(s, given, "all"))
      bytes == ConcatMap(chunks, LAMBDA chunk : NodeBytesIn(s, chunk, 0, NodeLengthOf(s, chunk)))
      bound == IF Slots(s, v).socket = 0 THEN NodeBindUdp(s, v, IF end.address.family = 4 THEN NodeAny4 ELSE NodeAny6, 0, 0).s ELSE s
      socket == NodeSocketAt(bound, Slots(bound, v).socket)
      to == IF end = Absent THEN socket.remote ELSE [end EXCEPT !.address = IF @ = NodeAny4 THEN NodeLoop4 ELSE IF @ = NodeAny6 THEN NodeLoop6 ELSE @]
      plain == NodeUnmapped(to.address)
      local == NodeUnmapped(socket.local.address)
      from == [address |-> IF local \notin {NodeAny4, NodeAny6} THEN local ELSE IF plain.family = 4 THEN NodeLoop4 ELSE NodeLoop6, port |-> socket.local.port]
      Arrive(state, n) ==
        LET other == NodeSocketAt(state, n)
            seen == IF other.local.address.family = 6 /\ from.address.family = 4 THEN [from EXCEPT !.address = NodeMapped(@)] ELSE from
        IN NodePollReader(NodeSetSocket(state, n, [inbox |-> Append(other.inbox, [from |-> seen, bytes |-> bytes])]), n)
  IN IF end # Absent /\ (IF end = Absent THEN FALSE ELSE end.address = Absent) THEN Ok(s, NodeErrno("EINVAL")) ELSE IF Slots(s, v).handle # "open" THEN Ok(s, NodeErrno("EBADF"))
     ELSE IF end # Absent /\ socket.remote # Absent THEN Ok(bound, NodeErrno("EISCONN")) ELSE IF Len(bytes) > Slots(s, v).sent THEN Ok(bound, NodeErrno("EMSGSIZE"))
     ELSE IF ~NodeIsOurs(plain) /\ ~NodeIsGroup(plain) THEN Ok(bound, NodeErrno(IF local = NodeLoop4 THEN "EADDRNOTAVAIL" ELSE "ENETUNREACH"))
     ELSE Ok(WebFold(Arrive, bound, SetToSeqFrom(NodeUdpAt(bound, to.address, to.port, from), <<>>)), IntV(Len(bytes) + 1))
NodeSendTo(s, v, a, family) == NodeSendUdp(s, v, a[2], IF Len(a) = 6 THEN [address |-> NodeGivenIp(s, a[5], family), port |-> NodeInt(a[4])] ELSE Absent)
Node_udp_wrap_UDP_send(s, this, a) == NodeSendTo(s, this, a, 4)
Node_udp_wrap_UDP_send6(s, this, a) == NodeSendTo(s, this, a, 6)
NodeReadUdp(s, v, count) ==
  LET slots == Slots(s, v)
      socket == NodeSocketAt(s, slots.socket)
      first == Head(socket.inbox)
      buffer == NodeBuffer(NodeSetSocket(s, slots.socket, [inbox |-> Tail(socket.inbox)]), first.bytes)
      address == NodeRecord(buffer.s, <<>>)
      told == NodeCall(NodeFillAddress(address.s, Val(address), first.from), v, SV("onmessage"), <<IntV(Len(first.bytes)), v, buffer.v, Val(address)>>).s
  IN IF IsExiting(s) \/ slots.handle # "open" \/ ~slots.isReading THEN s ELSE IF socket.inbox = <<>> THEN s ELSE IF count = 0 THEN NodePollStream(s, v) ELSE NodeReadUdp(told, v, count - 1)
NodeUdpOption(s, v, isFit) == IF Slots(s, v).socket = 0 \/ Slots(s, v).handle # "open" THEN Ok(s, NodeErrno("EBADF")) ELSE Ok(s, IF isFit THEN IntV(0) ELSE NodeErrno("EINVAL"))
Node_udp_wrap_UDP_setTTL(s, this, a) == NodeUdpOption(s, this, NodeInt(a[1]) \in 1 .. 255)
Node_udp_wrap_UDP_setMulticastTTL(s, this, a) == NodeUdpOption(s, this, NodeInt(a[1]) \in 0 .. 255)
Node_udp_wrap_UDP_setMulticastLoopback(s, this, a) == NodeUdpOption(s, this, NodeInt(a[1]) \in 0 .. 255)
Node_udp_wrap_UDP_setBroadcast(s, this, a) == NodeUdpOption(s, this, TRUE)
Node_udp_wrap_UDP_setMulticastInterface(s, this, a) == LET address == NodeReadIp(a[1].value) IN NodeUdpOption(s, this, IF address = Absent THEN FALSE ELSE NodeIsOurs(address))
NodeChangeGroup(s, v, given, face, isAdded) ==
  LET address == NodeReadIp(ToStr(s, given).c.value.value)
      bound == IF Slots(s, v).socket = 0 THEN NodeBindUdp(s, v, IF address.family = 4 THEN NodeAny4 ELSE NodeAny6, 0, 0).s ELSE s
      groups == Slots(bound, v).groups
      via == IF face \in {Undefined, Null} THEN NodeLoop4 ELSE NodeReadIp(face.value)
  IN IF Slots(s, v).handle # "open" THEN Ok(s, NodeErrno("EBADF")) ELSE IF address = Absent \/ via = Absent THEN Ok(s, NodeErrno("EINVAL")) ELSE IF ~NodeIsGroup(address) THEN Ok(bound, NodeErrno("EINVAL"))
     ELSE IF ~NodeIsOurs(via) THEN Ok(bound, NodeErrno("EADDRNOTAVAIL")) ELSE IF isAdded /\ address \in groups THEN Ok(bound, NodeErrno("EADDRINUSE")) ELSE IF ~isAdded /\ address \notin groups THEN Ok(bound, NodeErrno("EADDRNOTAVAIL"))
     ELSE Ok(SetSlots(bound, v, [groups |-> IF isAdded THEN groups \cup {address} ELSE groups \ {address}]), IntV(0))
Node_udp_wrap_UDP_addMembership(s, this, a) == NodeChangeGroup(s, this, a[1], a[2], TRUE)
Node_udp_wrap_UDP_dropMembership(s, this, a) == NodeChangeGroup(s, this, a[1], a[2], FALSE)
Node_udp_wrap_UDP_addSourceSpecificMembership(s, this, a) == NodeChangeGroup(s, this, a[2], a[3], TRUE)
Node_udp_wrap_UDP_dropSourceSpecificMembership(s, this, a) == NodeChangeGroup(s, this, a[2], a[3], FALSE)
Node_udp_wrap_UDP_bufferSize(s, this, a) ==
  LET slots == Slots(s, this)
      isReceived == a[2] = True
      Fail(error) == NodeOsFail(s, a[3], error, IF isReceived THEN "uv_recv_buffer_size" ELSE "uv_send_buffer_size")
      size == NodeInt(a[1])
  IN IF NumLess(NumFromInt(2147483647), a[1].value) THEN Fail("EINVAL") ELSE IF slots.socket = 0 THEN Fail("EBADF")
     ELSE IF size = 0 THEN Ok(s, IntV(IF isReceived THEN slots.received ELSE slots.sent)) ELSE Ok(SetSlots(s, this, IF isReceived THEN [received |-> size] ELSE [sent |-> size]), IntV(size))
Node_udp_wrap_UDP_getSendQueueSize(s, this, a) == Ok(s, IF Slots(s, this).handle # "open" THEN NodeErrno("EBADF") ELSE IntV(0))
Node_udp_wrap_UDP_getSendQueueCount(s, this, a) == Ok(s, IF Slots(s, this).handle # "open" THEN NodeErrno("EBADF") ELSE IntV(0))
