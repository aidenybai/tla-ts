\* What the navigator tells of the agent and its machine: one core, 8 GiB of memory, Linux on x86-64, and a user without a privacy preference.
\* User-Agent Client Hints. The brand that stands for no browser is fixed, as §9.1 lets an agent do for a version.
AgentBrands == <<[brand |-> SV("Not;A=Brand"), version |-> SV("8")], [brand |-> SV("tla-ts"), version |-> SV("1")]>>
AgentVersions == <<[brand |-> SV("Not;A=Brand"), version |-> SV("8.0.0.0")], [brand |-> SV("tla-ts"), version |-> SV("1.0.0.0")]>>
AgentPlain == [brands |-> AgentBrands, mobile |-> False, platform |-> SV("Linux")]
AgentSecrets ==
  [architecture |-> SV("x86"), bitness |-> SV("64"), formFactors |-> <<SV("Desktop")>>, fullVersionList |-> AgentVersions, model |-> EmptyStr, platformVersion |-> EmptyStr, uaFullVersion |-> SV("1.0.0.0"),
   wow64 |-> False]
NavigatorUA_get_userAgentData(s, this) == WebSame(s, this, "userAgentData", "NavigatorUAData", [realm |-> s.realmId])
NavigatorUAData_get_brands(s, this) ==
  LET list == WebOfValue(s, [k |-> "sequence", t |-> [k |-> "dictionary", name |-> "NavigatorUABrandVersion"]], AgentBrands) IN
  IF "brands" \in DOMAIN Slots(s, this) THEN Ok(s, Slots(s, this).brands) ELSE LET kept == SetIntegrityLevel(list.s, list.v, "frozen") IN Ok(SetSlots(kept.s, this, [brands |-> list.v]), list.v)
NavigatorUAData_get_mobile(s, this) == Ok(s, AgentPlain.mobile)
NavigatorUAData_get_platform(s, this) == Ok(s, AgentPlain.platform)
NavigatorUAData_toJSON(s, this, a) == LET made == WebOfDictionary(s, "UALowEntropyJSON", AgentPlain) IN Ok(made.s, made.v)
NavigatorUAData_getHighEntropyValues(s, this, a) ==
  LET isAsked(key) == \E i \in DOMAIN a[1] : a[1][i] = Str(WebAgentKeys[key])
      asked == IF PolicyAllows(s, WebHomeOf(s, this), N("ch-ua-high-entropy-values")) THEN {key \in DOMAIN AgentSecrets : isAsked(key)} ELSE {}
      made == WebOfDictionary(s, "UADataValues", AgentPlain @@ [key \in asked |-> AgentSecrets[key]])
  IN DeviceAnswer(made.s, made.v)
WebAgentKeys ==
  [architecture |-> N("architecture"), bitness |-> N("bitness"), formFactors |-> N("formFactors"), fullVersionList |-> N("fullVersionList"), model |-> N("model"), platformVersion |-> N("platformVersion"),
   uaFullVersion |-> N("uaFullVersion"), wow64 |-> N("wow64")]

NavigatorDeviceMemory_get_deviceMemory(s, this) == Ok(s, IntV(8))
\* CPU Performance puts a machine with one core in the first tier.
Navigator_get_cpuPerformance(s, this) == Ok(s, IntV(1))
GlobalPrivacyControl_get_globalPrivacyControl(s, this) == Ok(s, False)
\* isInputPending may always answer false (Early detection of input events §2.1).
Navigator_get_scheduling(s, this) == WebSame(s, this, "scheduling", "Scheduling", <<>>)
Scheduling_isInputPending(s, this, a) == Ok(s, False)
\* This host never discards a page.
Document_get_wasDiscarded(s, this) == Ok(s, False)

\* Input Device Capabilities.
InputDeviceCapabilities_new(s, this, a) == Ok(SetSlots(s, this, [firesTouchEvents |-> a[1]["firesTouchEvents"], pointerMovementScrolls |-> a[1]["pointerMovementScrolls"]]), this)
WebSlots_InputDeviceCapabilities == {"firesTouchEvents", "pointerMovementScrolls"}
