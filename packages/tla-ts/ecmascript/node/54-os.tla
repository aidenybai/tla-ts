\* The os binding (node_os.cc) of a fixed host: an idle Apple computer of 8 processors and 16 GiB that started an hour before the program.
NodeOsCount == 8
\* Environment::CollectUVExceptionInfo: a failed call describes its error in an object, which the library throws.
NodeOsFail(s, context, error, syscall) ==
  LET pairs == <<<<N("errno"), NodeErrno(error)>>, <<N("code"), Str(NodeUnits(error))>>, <<N("message"), Str(NodeErrnos[error].text)>>, <<N("syscall"), Str(NodeUnits(syscall))>>>>
  IN Ok(NodeGive(s, context, pairs), Undefined)
NodeOsNumber(units) == Num(StrToNum(units))
Node_os_getHostname(s, this, a) == Ok(s, SV("localhost"))
Node_os_getOSInformation(s, this, a) == CreateArrayFromList(s, <<SV("Darwin"), SV("Darwin Kernel Version 25.0.0"), SV("25.0.0"), SV("arm64")>>)
Node_os_getLoadAvg(s, this, a) == Ok(NodeWrite(NodeWrite(NodeWrite(s, a[1], 0, PosZero), a[1], 1, PosZero), a[1], 2, PosZero), Undefined)
Node_os_getUptime(s, this, a) == Ok(s, IntV(3600 + NodeNow(s) \div 1000))
Node_os_getTotalMem(s, this, a) == Ok(s, NodeOsNumber(N("17179869184")))
Node_os_getFreeMem(s, this, a) == Ok(s, NodeOsNumber(N("8589934592")))
Node_os_getAvailableParallelism(s, this, a) == Ok(s, IntV(NodeOsCount))
Node_os_getCPUs(s, this, a) ==
  CreateArrayFromList(s, FoldLeftSeq([i \in 1 .. NodeOsCount |-> <<SV("Apple M1"), IntV(2400), IntV(0), IntV(0), IntV(0), IntV(3600000), IntV(0)>>]))
Node_os_getInterfaceAddresses(s, this, a) ==
  LET mac == SV("00:00:00:00:00:00")
      One(address, mask, family, scope) == <<SV("lo0"), address, mask, family, mac, True, IntV(scope)>>
  IN CreateArrayFromList(s, One(SV("127.0.0.1"), SV("255.0.0.0"), SV("IPv4"), 0 - 1) \o One(SV("::1"), SV("ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff"), SV("IPv6"), 0)
                            \o One(SV("fe80::1"), SV("ffff:ffff:ffff:ffff::"), SV("IPv6"), 1))
NodeHome == N("/Users/node")
Node_os_getHomeDirectory(s, this, a) ==
  LET home == NodeEnvGet(s, N("HOME")) IN Ok(s, Str(IF home = Absent THEN NodeHome ELSE home))
Node_os_getUserInfo(s, this, a) ==
  LET encoding == IF IsObject(a[1]) THEN Get(s, a[1], SV("encoding")) ELSE Ok(s, Undefined)
      name == NodePathValue(encoding.s, N("node"), Val(encoding))
      home == NodePathValue(name.s, NodeHome, Val(encoding))
      shell == NodePathValue(home.s, N("/bin/zsh"), Val(encoding))
      made == NodeBare(shell.s, <<<<SV("uid"), IntV(NodeUser)>>, <<SV("gid"), IntV(NodeGroup)>>, <<SV("username"), name.v>>, <<SV("homedir"), home.v>>, <<SV("shell"), shell.v>>>>)
  IN IF IsAbrupt(encoding) THEN encoding ELSE made
\* A process may lower its own priority, which other processes don't have here, but not raise it.
Node_os_getPriority(s, this, a) == IF NodeInt(a[1]) \in {0, NodePid} THEN Ok(s, IntV(NodeState(s).priority)) ELSE NodeOsFail(s, a[2], "ESRCH", "uv_os_getpriority")
Node_os_setPriority(s, this, a) ==
  LET failed == IF NodeInt(a[1]) \notin {0, NodePid} THEN "ESRCH" ELSE IF NodeInt(a[2]) < NodeState(s).priority THEN "EACCES" ELSE Absent IN
  IF failed = Absent THEN Ok(SetNode(s, [priority |-> NodeInt(a[2])]), IntV(0)) ELSE Ok(NodeOsFail(s, a[3], failed, "uv_os_setpriority").s, NodeErrno(failed))
