\* process.env (node_env_var.cc), an object whose named properties are the environment's variables.
NodeEnvironment(s) == Alloc(s, MakeObject(Intrinsic(s, "ObjectPrototype"), "exotic", [isHosted |-> TRUE, iface |-> "environment"]))
NodeEnvGet(s, name) ==
  LET found == SelectSeq(NodeState(s).env, LAMBDA pair : pair[1] = name) IN IF found = <<>> THEN Absent ELSE found[1][2]
NodeEnvSet(s, name, value) ==
  LET env == NodeState(s).env IN
  SetNode(s, [env |-> IF NodeEnvGet(s, name) = Absent THEN Append(env, <<name, value>>) ELSE [i \in DOMAIN env |-> IF env[i][1] = name THEN <<name, value>> ELSE env[i]]])
Node_process_wrap_getEnvPairs(s, this, a) ==
  LET env == NodeState(s).env
      isOwn == IF IsObject(Arg(a, 1)) THEN (IF "iface" \in DOMAIN Slots(s, a[1]) THEN Slots(s, a[1]).iface = "environment" ELSE FALSE) ELSE FALSE
  IN IF ~isOwn THEN Ok(s, Undefined) ELSE CreateArrayFromList(s, [i \in DOMAIN env |-> Str(env[i][1] \o <<61>> \o env[i][2])])
NodeExotic(s, m, this, a) ==
  LET key == Arg(a, 1)
      isName == IsString(key)
      held == IF isName THEN NodeEnvGet(s, key.value) ELSE Absent
      Own(state) == Ok(state, IF held = Absent THEN Absent ELSE DataDesc(Str(held), TRUE, TRUE, TRUE))
      Refuse(text) == NodeThrow(s, "TypeError", N("ERR_INVALID_OBJECT_DEFINE_PROPERTY"), text)
  IN CASE Slots(s, this).iface = "storage" -> NodeStorageExotic(s, m, this, a)
       [] Slots(s, this).iface = "context" -> NodeContextExotic(s, m, this, a)
       [] m = "getOwn" -> Own(s)
       [] m = "keys" -> Ok(s, [i \in DOMAIN NodeState(s).env |-> Str(NodeState(s).env[i][1])])
       [] m = "proto" -> Ok(s, O(s, this).proto)
       [] m = "set" -> NodeEnvPut(s, key, a[2])
       [] m = "delete" -> Ok(IF isName THEN SetNode(s, [env |-> SelectSeq(NodeState(s).env, LAMBDA pair : pair[1] # key.value)]) ELSE s, True)
       [] m = "define" ->
            LET desc == a[2] IN
            IF desc.get # Absent \/ desc.set # Absent THEN Refuse(N("'process.env' does not accept an accessor(getter/setter) descriptor"))
            ELSE IF desc.value = Absent \/ desc.writable # TRUE \/ desc.enumerable # TRUE \/ desc.configurable # TRUE
            THEN Refuse(N("'process.env' only accepts a configurable, writable, and enumerable data descriptor")) ELSE NodeEnvPut(s, key, desc.value)
       [] OTHER -> Ok(s, False)
NodeEnvPut(s, key, v) ==
  LET name == ToStr(s, key)
      text == ToStr(name.s, v)
  IN IF IsAbrupt(name) THEN name ELSE IF IsAbrupt(text) THEN text ELSE Ok(NodeEnvSet(text.s, Val(name).value, Val(text).value), True)

\* The options (node_options.cc): what the library reads of them is their default values with the program's flags applied.
NodeOptionInfo ==
  LET entries == NodeShape_options_getCLIOptionsInfo.members[1][2].entries
      Type(shape) == LET own == SelectSeq(shape.members, LAMBDA one : one[1] = SV("type")) IN own[1][2].v.value.i
      Step(known, entry) == (entry[1].v.value :> Type(entry[2])) @@ known
  IN WebFold(Step, <<>>, entries)
NodeOptionImplies ==
  <<<<N("--inspect-brk"), N("--inspect")>>, <<N("--inspect-wait"), N("--inspect")>>, <<N("--experimental-require-module"), N("--require-module")>>, <<N("--trace-env-js-stack"), N("--trace-env")>>,
    <<N("--trace-env-native-stack"), N("--trace-env")>>, <<N("--watch-path"), N("--watch")>>, <<N("--eval"), N("[has_eval_string]")>>, <<N("--test-random-seed"), N("[has_test_random_seed]")>>,
    <<N("--report-signal"), N("--report-on-signal")>>, <<N("--vfs-load"), N("[vfs_load_set]")>>, <<N("--use-openssl-ca"), N("[ssl_openssl_cert_store]")>>>>
NodeValueShape(v) == [k |-> "value", v |-> v]
NodeOptionPut(known, name, shape) == (name :> shape) @@ known
NodeOptionSet(known, name, isOn) ==
  LET negated == N("--no") \o WebFrom(name, 2)
      own == NodeOptionPut(NodeOptionPut(known, name, NodeValueShape(Bool(isOn))), negated, NodeValueShape(Bool(~isOn)))
      implied == SelectSeq(NodeOptionImplies, LAMBDA pair : pair[1] = name)
  IN IF isOn /\ implied # <<>> THEN NodeOptionSet(own, implied[1][2], TRUE) ELSE own
NodeOptionsOf(flags, i, known) ==
  LET flag == flags[i]
      equals == WebFirstOf(flag, {61}, 1)
      spelled == SubSeq(flag, 1, equals - 1)
      name == IF Len(spelled) < 3 THEN spelled ELSE SubSeq(spelled, 1, 2) \o [j \in 1 .. Len(spelled) - 2 |-> IF spelled[j + 2] = 95 THEN 45 ELSE spelled[j + 2]]
      isNegated == FetchStarts(name, N("--no-")) /\ name \notin DOMAIN NodeOptionInfo
      bare == IF isNegated THEN N("--") \o WebFrom(name, 6) ELSE name
      type == IF bare \in DOMAIN NodeOptionInfo THEN NodeOptionInfo[bare] ELSE 1
      hasValue == equals <= Len(flag)
      text == IF hasValue THEN WebFrom(flag, equals + 1) ELSE IF i < Len(flags) THEN flags[i + 1] ELSE <<>>
      implied == SelectSeq(NodeOptionImplies, LAMBDA pair : pair[1] = bare)
      earlier == IF bare \in DOMAIN known THEN known[bare].items ELSE <<>>
      shape == CASE type \in {3, 4} -> NodeValueShape(Num(StrToNum(text))) [] type = 7 -> [k |-> "array", items |-> Append(earlier, NodeValueShape(Str(text)))] [] OTHER -> NodeValueShape(Str(text))
      put == NodeOptionPut(known, bare, shape)
  IN IF i > Len(flags) THEN known
     ELSE IF type \in {0, 1} THEN NodeOptionsOf(flags, i + 1, known)
     ELSE IF type = 2 THEN NodeOptionsOf(flags, i + 1, NodeOptionSet(known, bare, ~isNegated))
     ELSE NodeOptionsOf(flags, IF hasValue THEN i + 1 ELSE i + 2, IF implied = <<>> THEN put ELSE NodeOptionSet(put, implied[1][2], TRUE))
Node_options_getCLIOptionsValues(s, this, a) ==
  LET shape == NodeShape_options_getCLIOptionsValues
      given == NodeOptionsOf(NodeState(s).flags, 1, <<>>)
      members == [i \in DOMAIN shape.members |-> LET name == shape.members[i][1].value IN IF name \in DOMAIN given THEN <<shape.members[i][1], given[name]>> ELSE shape.members[i]]
      made == NodeMake(s, "", "", EmptyStr, [shape EXCEPT !.members = members])
  IN Ok(made.s, made.v)
NodeGiveShape(s, shape) == LET made == NodeMake(s, "", "", EmptyStr, shape) IN Ok(made.s, made.v)
Node_options_getCLIOptionsInfo(s, this, a) == NodeGiveShape(s, NodeShape_options_getCLIOptionsInfo)
Node_options_getEmbedderOptions(s, this, a) == NodeGiveShape(s, NodeShape_options_getEmbedderOptions)
Node_options_getEnvOptionsInputType(s, this, a) == NodeGiveShape(s, NodeShape_options_getEnvOptionsInputType)
Node_options_getNamespaceOptionsInputType(s, this, a) == NodeGiveShape(s, NodeShape_options_getNamespaceOptionsInputType)
Node_options_getOptionsAsFlags(s, this, a) == NodeListOf(s, NodeState(s).flags)
Node_uv_getErrorMap(s, this, a) == NodeGiveShape(s, NodeShape_uv_getErrorMap)
Node_uv_errname(s, this, a) ==
  LET entries == NodeShape_uv_getErrorMap.entries
      found == SelectSeq(entries, LAMBDA entry : entry[1].v = a[1])
  IN Ok(s, IF found = <<>> THEN Str(N("Unknown system error ") \o NumToString(a[1].value)) ELSE found[1][2].items[1].v)

\* The user that the process runs as (node_credentials.cc).
Node_credentials_safeGetenv(s, this, a) == LET held == NodeEnvGet(s, a[1].value) IN Ok(s, IF held = Absent THEN Undefined ELSE Str(held))
Node_credentials_getTempDir(s, this, a) ==
  LET held == SelectSeq(<<NodeEnvGet(s, N("TMPDIR")), NodeEnvGet(s, N("TMP")), NodeEnvGet(s, N("TEMP"))>>, LAMBDA one : one # Absent /\ one # <<>>)
      dir == held[1]
  IN Ok(s, IF held = <<>> THEN Undefined ELSE Str(IF Len(dir) > 1 /\ dir[Len(dir)] = 47 THEN SubSeq(dir, 1, Len(dir) - 1) ELSE dir))
Node_credentials_getuid(s, this, a) == Ok(s, IntV(NodeUser))
Node_credentials_geteuid(s, this, a) == Ok(s, IntV(NodeUser))
Node_credentials_getgid(s, this, a) == Ok(s, IntV(NodeGroup))
Node_credentials_getegid(s, this, a) == Ok(s, IntV(NodeGroup))
Node_credentials_getgroups(s, this, a) == CreateArrayFromList(s, <<IntV(NodeGroup)>>)
\* A user or group of another name gives 1 and what isn't the process's own fails.
NodeSetUser(s, v, own, syscall) ==
  LET failed == NodeErrnoError(s, "EPERM", syscall, <<>>, Absent) IN
  IF IsString(v) THEN Ok(s, IntV(1)) ELSE IF v = IntV(own) THEN Ok(s, IntV(0)) ELSE ThrowValue(failed.s, failed.v)
Node_credentials_setuid(s, this, a) == NodeSetUser(s, a[1], NodeUser, "setuid")
Node_credentials_seteuid(s, this, a) == NodeSetUser(s, a[1], NodeUser, "seteuid")
Node_credentials_setgid(s, this, a) == NodeSetUser(s, a[1], NodeGroup, "setgid")
Node_credentials_setegid(s, this, a) == NodeSetUser(s, a[1], NodeGroup, "setegid")

\* The process's methods (node_process_methods.cc). Each reading of a clock takes a tenth of a millisecond.
NodeUptime(s) == NumAdd(WebClockNumber(s), NumFromInt(40))
NodeHighTime(s) == NumAdd(NumMul(WebClockNumber(s), NumFromInt(1000000)), NumFromInt(1000000000))
Node_process_methods_hrtime(s, this, a) ==
  LET s1 == WebClockTick(s)
      now == NodeHighTime(s1)
      billion == NumFromInt(1000000000)
      seconds == MathFloor(NumDivide(now, billion))
      field == NodeField(s, "process_methods", N("hrtimeBuffer"))
  IN Ok(NodeWrite(NodeWrite(NodeWriteInt(s1, field, 0, 0), field, 1, seconds), field, 2, NumSub(now, NumMul(seconds, billion))), Undefined)
Node_process_methods_hrtimeBigInt(s, this, a) ==
  LET s1 == WebClockTick(s) IN Ok(NodePutBytes(s1, NodeField(s, "process_methods", N("hrtimeBuffer")), 0, NodeLittle(NodeHighTime(s1), 8)), Undefined)
Node_process_methods_uptime(s, this, a) == LET s1 == WebClockTick(s) IN Ok(s1, Num(NumDivide(NodeUptime(s1), NumFromInt(1000))))
Node_process_methods_cwd(s, this, a) == Ok(s, Str(NodeState(s).directory))
Node_process_methods_chdir(s, this, a) ==
  LET found == NodeFind(s, a[1].value, TRUE)
      kind == NodeInodeAt(s, found.at).kind
      failed == NodeUvError(s, IF found.error # "" THEN found.error ELSE "ENOTDIR", "chdir", NodeState(s).directory, a[1].value)
  IN IF found.error # "" \/ kind # "directory" THEN ThrowValue(failed.s, failed.v) ELSE Ok(SetNode(s, [directory |-> NodePathText(found.names)]), Undefined)
Node_process_methods_umask(s, this, a) == Ok(IF NodeIsGiven(a, 1) THEN SetNode(s, [umask |-> NodeInt(a[1]) % 512]) ELSE s, IntV(NodeState(s).umask))
NodeFillWith(s, array, list) == WebFold(LAMBDA state, i : NodeWriteInt(state, array, i - 1, list[i]), s, [i \in DOMAIN list |-> i])
Node_process_methods_memoryUsage(s, this, a) == Ok(NodeFillWith(s, a[1], <<52428800, 6291456, 5242880, 1572864, 10515>>), Undefined)
Node_process_methods_rss(s, this, a) == Ok(s, IntV(52428800))
Node_process_methods_constrainedMemory(s, this, a) == Ok(s, IntV(0))
Node_process_methods_availableMemory(s, this, a) == Ok(s, Num(StrToNum(N("8589934592"))))
NodeSpentTime(s) == 40000 + 1000 * WebState(s).time + 100 * WebState(s).tenths
Node_process_methods_cpuUsage(s, this, a) == LET s1 == WebClockTick(s) IN Ok(NodeFillWith(s1, a[1], <<NodeSpentTime(s1), 8000>>), Undefined)
Node_process_methods_threadCpuUsage(s, this, a) == LET s1 == WebClockTick(s) IN Ok(NodeFillWith(s1, a[1], <<NodeSpentTime(s1), 8000>>), Undefined)
Node_process_methods_resourceUsage(s, this, a) == Ok(NodeFillWith(s, a[1], <<NodeSpentTime(s), 8000, 51200, 0, 0, 0, 3000, 1, 0, 0, 0, 0, 0, 0, 10, 100>>), Undefined)
Node_process_methods__getActiveRequests(s, this, a) == CreateArrayFromList(s, <<>>)
Node_process_methods__getActiveHandles(s, this, a) == CreateArrayFromList(s, SelectSeq(NodeHandleList(s), LAMBDA v : NodeIsHeld(s, v)))
NodeHandleList(s) == LET ids == SetToSeqFrom(NodeState(s).handles, <<>>) IN [i \in DOMAIN ids |-> Obj(ids[i])]
Node_process_methods_setEmitWarningSync(s, this, a) == NodeKeep(s, "warn", a[1])
Node_process_methods__rawDebug(s, this, a) == Ok(NodePrint(s, 2, NodeBytesOf(a[1].value, NodeUtf8) \o <<10>>), Undefined)
Node_process_methods__debugEnd(s, this, a) == Ok(s, Undefined)
Node_process_methods_abort(s, this, a) == Exited(NodeExit(s, 134))
Node_process_methods__kill(s, this, a) ==
  LET pid == NodeInt(a[1])
      signal == NodeInt(a[2])
      n == IF pid = 0 THEN NodeSelf(s) ELSE pid - NodePid + 1
      sent == NodeKill(s, n, signal)
  IN IF pid = NodeParentPid(s) /\ NodeSelf(s) = 1 THEN Ok(s, IntV(0)) ELSE IF n # NodeSelf(s) THEN Ok(sent.s, IF sent.error = "" THEN IntV(0) ELSE NodeErrno(sent.error)) ELSE IF signal < 0 \/ signal > 31 THEN Ok(s, NodeErrno("EINVAL")) ELSE IF signal = 0 THEN Ok(s, IntV(0)) ELSE NodeRaise(s, signal)
\* A signal ends the process where no handle waits for it.
NodeRaise(s, signal) ==
  LET waiting == NodeSignalHandles(s, signal)
      Step(state, v) == NodeLater(state, 0, [kind |-> "signal", handle |-> v, signal |-> signal])
  IN IF waiting # <<>> THEN Ok(WebFold(Step, s, waiting), IntV(0)) ELSE IF signal \in NodeQuietSignals THEN Ok(s, IntV(0)) ELSE Exited(NodeExit(NodeFinish(s, 0, signal), 128 + signal))
Node_process_methods_loadEnvFile(s, this, a) ==
  LET path == IF Len(a) = 0 THEN N(".env") ELSE NodePathOf(s, a[1])
      found == NodeFind(s, path, TRUE)
      pairs == NodeEnvPairs(WebUtf8Decode(NodeHeld(s, found).bytes))
      failed == NodeErrnoError(s, found.error, "open", <<>>, path)
      Step(state, pair) == IF NodeEnvGet(state, pair[1].value) = Absent THEN NodeEnvSet(state, pair[1].value, pair[2].value) ELSE state
  IN IF found.error # "" THEN ThrowValue(failed.s, failed.v) ELSE Ok(WebFold(Step, s, pairs), Undefined)

\* What nobody watches: trace events, the inspector and a heap snapshot's hooks.
Node_trace_events_hasAgent(s, this, a) == Ok(s, True)
Node_trace_events_getEnabledCategories(s, this, a) == Ok(s, Undefined)
Node_trace_events_setTraceCategoryStateUpdateHandler(s, this, a) == NodeKeep(s, "traceState", a[1])
Node_trace_events_getCategoryEnabledBuffer(s, this, a) == LET made == NodeTyped(s, "Uint8Array", 1) IN Ok(made.s, made.v)
Node_trace_events_isTraceCategoryEnabled(s, this, a) == Ok(s, False)
Node_trace_events_trace(s, this, a) == Ok(s, Undefined)
Node_mksnapshot_setSerializeCallback(s, this, a) == Ok(s, Undefined)
Node_mksnapshot_setDeserializeCallback(s, this, a) == Ok(s, Undefined)
Node_mksnapshot_setDeserializeMainFunction(s, this, a) == Ok(s, Undefined)
Node_inspector_consoleCall(s, this, a) == Call(s, a[2], this, SubSeq(a, 3, Len(a)))
Node_inspector_setConsoleExtensionInstaller(s, this, a) == NodeKeep(s, "installConsole", a[1])
Node_inspector_registerAsyncHook(s, this, a) == Ok(s, Undefined)
Node_inspector_isEnabled(s, this, a) == Ok(s, False)
Node_inspector_setupNetworkTracking(s, this, a) == Ok(s, Undefined)
Node_inspector_url(s, this, a) == Ok(s, Undefined)
Node_wasm_web_api_setImplementation(s, this, a) == NodeKeep(s, "streamWasm", a[1])
Node_module_wrap_setImportModuleDynamicallyCallback(s, this, a) == NodeKeep(s, "importModule", a[1])
Node_module_wrap_setInitializeImportMetaObjectCallback(s, this, a) == NodeKeep(s, "importMeta", a[1])
Node_module_wrap_setImportMetaResolveInitializer(s, this, a) == NodeKeep(s, "importMetaResolve", a[1])
Node_messaging_setDeserializerCreateObjectFunction(s, this, a) == NodeKeep(s, "createClone", a[1])
Node_performance_setupObservers(s, this, a) == NodeKeep(s, "observe", a[1])
Node_performance_markBootstrapComplete(s, this, a) == Ok(s, Undefined)
Node_performance_loopIdleTime(s, this, a) == Ok(s, IntV(0))
Node_performance_now(s, this, a) == LET s1 == WebClockTick(s) IN Ok(s1, Num(NodeUptime(s1)))
Node_worker_getEnvMessagePort(s, this, a) == Ok(s, Undefined)
Node_permission_has(s, this, a) == Ok(s, True)
Node_sea_isSea(s, this, a) == Ok(s, False)
Node_sea_isVfsEnabled(s, this, a) == Ok(s, False)
Node_sea_isVfsArchiveEnabled(s, this, a) == Ok(s, False)
Node_sea_isExperimentalSeaWarningNeeded(s, this, a) == Ok(s, False)
Node_config_getDefaultLocale(s, this, a) == Ok(s, SV("en-US"))
