\* The web's part of a realm (Web IDL §3.7 to §3.13), which a Window realm has beside JavaScript's
\* intrinsics: for each interface X, its interface object WebX, its prototype WebXPrototype, and
\* WebOwnX, whose properties each of its objects gets. WebAgent holds what the agent keeps outside
\* any object.
WebM(o, k, family, name, len, w) == [t |-> "wm", o |-> o, k |-> k, id |-> <<family, name>>, len |-> len, w |-> w]
WebG(o, k, family, get, set, c) == [t |-> "wg", o |-> o, k |-> k, get |-> <<family, get>>, set |-> <<family, set>>, c |-> c]

WebInterfaceObjects(s, realm, x) ==
  LET At(name) == Obj(realm[name])
      parent == CASE x.name = "DOMException" -> <<"FunctionPrototype", "ErrorPrototype">>
                  [] x.name = "Module" -> <<"AbstractModuleSource", "AbstractModuleSourcePrototype">>
                  [] x.parent = "" -> <<"FunctionPrototype", "ObjectPrototype">>
                  [] x.name = "Window" -> <<"WebEventTarget", "WebWindowProperties">>
                  [] OTHER -> <<"Web" \o x.parent, "Web" \o x.parent \o "Prototype">>
      prototype == PutProp(PutProp(MakeObject(At(parent[2]), "ordinary", [none |-> TRUE]), SV("constructor"),
                                   DataDesc(At("Web" \o x.name), TRUE, FALSE, TRUE)),
                           SymToStringTag, DataDesc(Str(x.tag), FALSE, FALSE, TRUE))
      interface == [BuiltinObject(At(parent[1]), <<"Web" \o x.name, "constructor">>, x.length, x.units, TRUE, Empty, s.realmId)
                    EXCEPT !.slots.initialName = x.units]
      own == MakeObject(Null, "ordinary", [none |-> TRUE])
  IN IF x.kind = "namespace"
     THEN <<PutProp(MakeObject(IF x.name = "console" THEN At("WebconsolePrototype") ELSE At("ObjectPrototype"), "ordinary", [none |-> TRUE]), SymToStringTag,
                    DataDesc(Str(x.units), FALSE, FALSE, TRUE)),
            MakeObject(At("ObjectPrototype"), "ordinary", [none |-> TRUE]), own>>
     ELSE <<IF x.kind = "callback" THEN interface ELSE PutProp(interface, SV("prototype"), DataDesc(At("Web" \o x.name \o "Prototype"), FALSE, FALSE, FALSE)),
            IF x.isGlobal THEN [prototype EXCEPT !.class = "immutableProto"] ELSE prototype, own>>

WebAgentStart ==
  [unshown |-> {}, hasSmil |-> FALSE, morphs |-> <<>>, morphCalls |-> <<>>, capturing |-> Null, visiting |-> Null, smils |-> <<>>, smiling |-> <<>>, moors |-> <<>>, hasSkips |-> FALSE, skippers |-> <<>>, sizers |-> <<>>, tries |-> <<>>, hasAnchors |-> FALSE, muted |-> <<>>, tour |-> Absent, trove |-> TroveStart, pick |-> [names |-> <<>>], vouchers |-> <<>>, sealed |-> {}, serving |-> Absent, scripted |-> <<>>, sources |-> <<>>, gear |-> <<>>, seekers |-> <<>>, filming |-> <<>>, painters |-> <<>>, notices |-> <<>>, pushes |-> <<>>, hauls |-> <<>>, clip |-> ClipStart, vault |-> [held |-> <<>>, silenced |-> <<>>, seen |-> <<>>], wallet |-> [next |-> 1, held |-> <<>>], brokers |-> IdpStart, isGuarded |-> FALSE, till |-> [mode |-> N("none"), bound |-> <<>>], wallets |-> [acts |-> <<>>, active |-> <<>>], clusters |-> <<>>, domains |-> <<>>, embeds |-> {}, autos |-> {}, isMirroring |-> FALSE, hasMedia |-> FALSE, floor |-> Absent, held |-> Absent, wasm |-> Empty, grants |-> <<>>, sensors |-> <<>>, sensing |-> <<>>, place |-> [code |-> 2, data |-> <<>>], placing |-> <<>>, pressure |-> Absent, pressing |-> <<>>, posture |-> N("continuous"), tastes |-> <<>>, screen |-> [held |-> N("landscape-primary"), natural |-> N("landscape"), lock |-> Absent], hasMotion |-> FALSE, hasDrawings |-> FALSE, isTiming |-> FALSE, actedAt |-> Absent, hasFaces |-> FALSE, hasAliases |-> FALSE, hasGates |-> FALSE, profilers |-> <<>>, uprooted |-> {}, touched |-> {}, laids |-> <<>>, former |-> <<>>, veiled |-> {}, isStyling |-> FALSE, isSteady |-> FALSE, owned |-> <<>>, past |-> <<>>, styled |-> {}, moving |-> <<>>, timelines |-> <<>>, motionEvents |-> <<>>, frameAt |-> 0, hasSnaps |-> FALSE, snaps |-> {}, settled |-> {}, hasStands |-> FALSE, stands |-> <<>>, user |-> UserStart, userName |-> Absent, pointerLock |-> Absent, isFulling |-> FALSE, shooting |-> <<>>, layouts |-> <<>>, isWatching |-> FALSE, medias |-> <<>>, resizers |-> <<>>, intersectors |-> <<>>, lazies |-> <<>>, isCompiling |-> FALSE, hostMessage |-> Absent, timeOrigin |-> Absent, tasks |-> <<>>, time |-> 1, tenths |-> 0, posts |-> <<>>, workers |-> <<>>, hasWorkers |-> FALSE, handshakes |-> <<>>, thrown |-> Absent, locks |-> [held |-> <<>>, queue |-> <<>>], idb |-> [databases |-> <<>>, links |-> <<>>, live |-> <<>>, opens |-> <<>>, fresh |-> <<>>], cached |-> <<>>, rejecting |-> <<>>, hasCookieStore |-> FALSE, areas |-> <<>>, frames |-> <<>>, nextFrame |-> 1, nesting |-> 0, sequence |-> 0, depth |-> 0, entered |-> <<>>, isCheckpoint |-> FALSE,
   reporting |-> {}, peers |-> <<>>, hasRims |-> FALSE, rares |-> {}, leaving |-> 0, hasForeign |-> FALSE, errors |-> <<>>, ranges |-> <<>>, iterators |-> <<>>, focusWay |-> "shown", isPointed |-> FALSE, isFocusing |-> FALSE, front |-> 1, hasShadows |-> FALSE, signals |-> <<>>, hasFrames |-> FALSE, scriptPage |-> 1, script |-> ScriptPlain, scripts |-> <<>>, parsed |-> <<>>, evalFile |-> 0, loadError |-> <<>>, loadEnd |-> 0, loadTo |-> Absent, random |-> Absent, ports |-> <<>>, blobs |-> <<>>, channels |-> <<>>, constructing |-> <<>>, hasScoped |-> FALSE, definitions |-> <<>>, reactions |-> <<>>,
   backup |-> <<>>, isBackupRunning |-> FALSE, cacheLists |-> <<>>, cacheNames |-> <<>>, disk |-> [nodes |-> <<>>, roots |-> <<>>], buckets |-> <<>>, shelves |-> <<>>, hasObservers |-> FALSE, hasIterators |-> FALSE, isNotifyQueued |-> FALSE, pendingObservers |-> {}, hasNamed |-> FALSE, hasAssociated |-> FALSE, hasOverlays |-> FALSE, cookies |-> <<>>, logins |-> <<>>, preflights |-> <<>>, hostStore |-> <<>>, netDelay |-> 0, isHeld |-> FALSE, hasForms |-> FALSE, hasMirrors |-> FALSE, hasParserForm |-> FALSE, hasBase |-> FALSE]

\* What the agent keeps for each Window and its document: container is the element that embeds it,
\* and opener the Window that opened it, each Null where there is none. A page is initial until it
\* leaves its first about:blank.
WebPageStart ==
  [served |-> WebServedStart, isRevealed |-> FALSE, inbound |-> Absent, ceiling |-> <<>>, payer |-> Absent, preloads |-> <<>>, passage |-> PassageStart, hasAccess |-> FALSE, creases |-> <<>>, embedder |-> SealNone, severing |-> SealNone, shadow |-> 0, initial |-> Absent, maker |-> Absent, isSealed |-> FALSE, isIsolated |-> FALSE, nonce |-> <<>>, fitting |-> "unset", icb |-> Absent, fitted |-> Absent, portalled |-> "none", porter |-> Null, dock |-> Null, isDocked |-> FALSE, lent |-> <<>>, gates |-> <<>>, isInstalling |-> FALSE, isProfiled |-> FALSE, delegated |-> <<>>, paying |-> Null, asking |-> {}, isClipDue |-> FALSE, group |-> 0, isKeyed |-> FALSE, arrived |-> Absent, ancestors |-> <<>>, focusedAt |-> 0, declared |-> [told |-> <<>>, noted |-> <<>>], statuses |-> <<>>, isDropping |-> FALSE, presenting |-> Absent, turned |-> Absent, locking |-> Absent, orienting |-> {}, sensed |-> <<>>, usedAt |-> Absent, hasActed |-> FALSE, hasHistoryUse |-> FALSE, watchers |-> <<>>, watchLimit |-> 1, mayWatchMore |-> TRUE, didUnlock |-> FALSE, startAt |-> Null, autofocus |-> <<>>, isAutofocused |-> FALSE,
   worker |-> Absent, handles |-> <<>>, nextHandle |-> 1, currentEvent |-> Undefined, document |-> Null, selected |-> Null, composed |-> Null, hasSelectionTask |-> FALSE, focused |-> Null, name |-> EmptyStr,
   fontSets |-> <<>>, drawn |-> {}, referred |-> <<>>, pictures |-> <<>>, sights |-> SightStart, films |-> FilmStart, deeds |-> DeedStart, shifts |-> ShiftStart, loaf |-> Absent, regions |-> RegionStart, trails |-> TrailStart, delays |-> {}, deferred |-> <<>>, ordered |-> <<>>, modules |-> <<>>, importMap |-> [imports |-> <<>>, scopes |-> <<>>, integrity |-> <<>>], resolved |-> {}, currentScript |-> Null, container |-> Null, opener |-> Null, isInitial |-> TRUE, isClosed |-> FALSE, entries |-> <<>>, entry |-> 1, shownState |-> Null, iteratorPrototypes |-> <<>>, born |-> 0, steps |-> [start |-> PosZero], resources |-> <<>>, idle |-> <<>>, nextIdle |-> 1, created |-> Absent, rejected |-> <<>>, outstanding |-> <<>>,
   run |-> 0, redirects |-> 0, activated |-> Absent, was |-> Null, step |-> 0, first |-> 0, lost |-> {}, navigation |-> 0, isLoaded |-> FALSE, isShowing |-> FALSE, isUnloading |-> FALSE, isClosing |-> FALSE,
   isOpened |-> FALSE, isPopup |-> FALSE, bounds |-> Absent, unfull |-> Empty, policy |-> Absent, viewed |-> Absent, flags |-> {}, given |-> {}, permitted |-> Null, origin |-> Absent, tuple |-> 0, isSecure |-> FALSE,
   csp |-> CspNone, demand |-> Absent, outside |-> 0, schemers |-> {}, referring |-> NetPolicyStart, markup |-> <<>>, unloaded |-> <<PosZero, PosZero>>, status |-> 200, endpoints |-> <<>>, reports |-> <<>>, outbox |-> <<>>, observers |-> <<>>, sound |-> SoundStart, capture |-> CaptureStart]

AddWebProperty(s, p) ==
  LET owner == Intrinsic(s, p.o) IN
  CASE p.o = "GlobalObject" /\ O(s, owner).slots.iface # "Window" -> s
    [] p.t = "wm" ->
         LET f == BuiltinForKey(s, p.id, p.len, p.k, <<>>) IN SetO(f.s, owner, PutProp(O(f.s, owner), p.k, DataDesc(f.v, p.w, TRUE, p.w)))
    [] p.t = "wg" ->
         LET g == BuiltinForKey(s, p.get, 0, p.k, N("get"))
             st == IF p.set[2] = "" THEN [s |-> g.s, v |-> Undefined] ELSE BuiltinForKey(g.s, p.set, 1, p.k, N("set"))
         IN SetO(st.s, owner, PutProp(O(st.s, owner), p.k, AccessorDesc(g.v, st.v, TRUE, p.c)))
    [] p.t = "factory" ->
         LET units == p.k.value
             f == Alloc(s, PutProp(BuiltinObject(Intrinsic(s, "FunctionPrototype"), p.id, p.len, units, TRUE, Empty, s.realmId), SV("prototype"),
                                   DataDesc(Intrinsic(s, "Web" \o p.interface \o "Prototype"), FALSE, FALSE, FALSE)))
         IN SetO(f.s, owner, PutProp(O(f.s, owner), p.k, DataDesc(f.v, TRUE, FALSE, TRUE)))
    [] p.t = "link" -> SetO(s, owner, PutProp(O(s, owner), p.k, DataDesc(Intrinsic(s, p.to), TRUE, FALSE, TRUE)))
    [] p.t = "error" ->
         LET Values(o, pairs) == WebFold(LAMBDA made, pair : PutProp(made, pair[1], DataDesc(pair[2], TRUE, FALSE, TRUE)), o, pairs)
             proto == Alloc(s, MakeObject(Intrinsic(s, "ErrorPrototype"), "ordinary", [none |-> TRUE]))
             f == Alloc(proto.s, PutProp(BuiltinObject(Intrinsic(s, "Error"), <<"NativeError", p.name>>, 1, p.k.value, TRUE, Empty, s.realmId), SV("prototype"), DataDesc(proto.v, FALSE, FALSE, FALSE)))
             realm == f.s.realm @@ (p.name :> f.v.id) @@ ((p.name \o "Prototype") :> proto.v.id)
             s1 == [f.s EXCEPT !.realm = realm, !.realms[s.realmId].intrinsics = realm]
         IN SetO(SetO(s1, proto.v, Values(O(s1, proto.v), <<<<SV("constructor"), f.v>>, <<SV("name"), p.k>>, <<SV("message"), EmptyStr>>>>)), owner, Values(O(s1, owner), <<<<p.k, f.v>>>>))
    [] p.t = "v" -> SetO(s, owner, PutProp(O(s, owner), p.k, DataDesc(p.v, p.w, p.e, p.c)))
    [] p.t = "unscopables" ->
         LET known == IF HasProp(O(s, owner), SymUnscopables) THEN O(s, owner).props[NamedBucket][SymUnscopables].value ELSE Empty
             o == IF known = Empty THEN OrdinaryObjectCreate(s, Null) ELSE Ok(s, known)
             s1 == SetO(o.s, Val(o), WithDataProps(O(o.s, Val(o)), [i \in DOMAIN p.names |-> <<p.names[i], True>>]))
         IN SetO(s1, owner, PutProp(O(s1, owner), SymUnscopables, DataDesc(Val(o), FALSE, FALSE, TRUE)))
    [] p.t = "iterable" -> AddWebIterable(s, owner, p)

\* The members that an iterable declaration, or an indexed getter without one, adds (§3.7.9).
AddWebIterable(s, owner, p) ==
  LET Array(name) == O(s, Intrinsic(s, "ArrayPrototype")).props[NamedBucket][name].value
      WithValue(state, key, v, isEnumerable) == SetO(state, owner, PutProp(O(state, owner), key, DataDesc(v, TRUE, isEnumerable, TRUE)))
      family == "Web" \o p.interface
      Method(state, key, name, len) == BuiltinForKey(state, <<family, name>>, len, key, <<>>)
  IN CASE p.kind = "indexed" -> WithValue(s, SymIterator, Array(SV("values")), FALSE)
       [] p.kind = "value" ->
            LET s1 == WithValue(s, SymIterator, Array(SV("values")), FALSE)
                s2 == WithValue(s1, SV("entries"), Array(SV("entries")), TRUE)
                s3 == WithValue(s2, SV("keys"), Array(SV("keys")), TRUE)
                s4 == WithValue(s3, SV("values"), Array(SV("values")), TRUE)
            IN WithValue(s4, SV("forEach"), Array(SV("forEach")), TRUE)
       [] p.kind = "pair" ->
            LET entries == Method(s, SV("entries"), "entries", 0)
                s1 == WithValue(WithValue(entries.s, SV("entries"), entries.v, TRUE), SymIterator, entries.v, FALSE)
                keys == Method(s1, SV("keys"), "keys", 0)
                values == Method(WithValue(keys.s, SV("keys"), keys.v, TRUE), SV("values"), "values", 0)
                each == Method(WithValue(values.s, SV("values"), values.v, TRUE), SV("forEach"), "forEach", 1)
            IN WithValue(each.s, SV("forEach"), each.v, TRUE)
       [] p.kind = "asyncPair" ->
            LET entries == Method(s, SV("entries"), "entries", 0)
                keys == Method(WithValue(WithValue(entries.s, SV("entries"), entries.v, TRUE), SymAsyncIterator, entries.v, FALSE), SV("keys"), "keys", 0)
                values == Method(WithValue(keys.s, SV("keys"), keys.v, TRUE), SV("values"), "values", 0)
            IN WithValue(values.s, SV("values"), values.v, TRUE)
       [] p.kind = "asyncValue" ->
            LET values == Method(s, SV("values"), "values", 0) IN WithValue(WithValue(values.s, SV("values"), values.v, TRUE), SymAsyncIterator, values.v, FALSE)
       [] OTHER -> \* A maplike or setlike declaration (§3.7.11 and §3.7.12).
            LET isMap == p.kind = "maplike"
                main == IF isMap THEN "entries" ELSE "values"
                size == BuiltinForKey(s, <<family, "size">>, 0, SV("size"), N("get"))
                s1 == SetO(size.s, owner, PutProp(O(size.s, owner), SV("size"), AccessorDesc(size.v, Undefined, TRUE, TRUE)))
                Arity(name) == IF name \in {"entries", "keys", "values", "clear"} THEN 0 ELSE IF name = "set" THEN 2 ELSE 1
                Add(state, name) ==
                  LET f == Method(state, Str(WebUnitsOf(name)), name, Arity(name))
                      s2 == WithValue(f.s, Str(WebUnitsOf(name)), f.v, TRUE)
                      s3 == IF name = "values" /\ ~isMap THEN WithValue(s2, SV("keys"), f.v, TRUE) ELSE s2
                  IN IF name = main THEN WithValue(s3, SymIterator, f.v, FALSE) ELSE s3
            IN WebFold(Add, s1, SelectSeq(p.names, LAMBDA name : isMap \/ name # "keys"))
WebUnitsOf(name) ==
  CASE name = "entries" -> N("entries") [] name = "forEach" -> N("forEach") [] name = "has" -> N("has") [] name = "keys" -> N("keys") [] name = "values" -> N("values")
    [] name = "get" -> N("get") [] name = "clear" -> N("clear") [] name = "delete" -> N("delete") [] name = "set" -> N("set") [] name = "add" -> N("add")
\* Adds the properties from first to last by halves. Reading the first half's heap before the second
\* half starts keeps the recursion as deep as the halves nest, where arguments are lazy. TLC evaluates a
\* constant that a configuration replaces at each reference, so the tables come as arguments.
AddWebProperties(s, members, first, last) ==
  IF first = last THEN AddWebProperty(s, members[first])
  ELSE LET middle == (first + last) \div 2
           half == AddWebProperties(s, members, first, middle)
       IN IF half.objs.size = 0 THEN half ELSE AddWebProperties(half, members, middle + 1, last)

\* Defines the interface objects on the global object, with their legacy window aliases.
AddWebGlobal(s, x) ==
  LET global == Intrinsic(s, "GlobalObject")
      desc == DataDesc(Intrinsic(s, "Web" \o x.name), TRUE, FALSE, TRUE)
      Put(state, units) == SetO(state, global, PutProp(O(state, global), Str(units), desc))
      s1 == IF x.isShown THEN Put(s, x.units) ELSE s
  IN IF x.aliases = <<>> THEN s1 ELSE IF Len(x.aliases) = 1 THEN Put(s1, x.aliases[1]) ELSE Put(Put(s1, x.aliases[1]), x.aliases[2])
AddWebGlobals(s, interfaces, first, last) ==
  IF first = last THEN AddWebGlobal(s, interfaces[first])
  ELSE LET middle == (first + last) \div 2
           half == AddWebGlobals(s, interfaces, first, middle)
       IN IF half.objs.size = 0 THEN half ELSE AddWebGlobals(half, interfaces, middle + 1, last)

\* Takes away what only a secure context gets (Web IDL §3.3.15) from the current realm.
WebHideSecure(s) == WebHideNames(s, WebSecureNames)
WebHideNames(s, list) ==
  LET Hide(state, entry) ==
        LET owner == Intrinsic(state, entry[1])
            o == O(state, owner)
            named == o.props[NamedBucket]
        IN SetO(state, owner, [o EXCEPT !.props[NamedBucket] = [name \in DOMAIN named \ entry[2] |-> named[name]], !.keys = SelectSeq(@, LAMBDA k : k \notin entry[2])])
  IN WebFold(Hide, s, list)
\* Gives the current realm the web's intrinsics, whose global object becomes a Window or a worker's scope.
WebRealm(s, scope) ==
  LET offset == s.objs.size
      places == WebIntrinsicIndex
      interfaces == WebInterfaces
      members == WebRealmMembers
      realm == s.realm @@ [name \in DOMAIN places |-> offset + places[name]]
      agent == MakeObject(Null, "cell", WebAgentStart @@ WebPageStart)
      named == PutProp([MakeObject(Obj(realm["WebEventTargetPrototype"]), "exotic", [isWindowProperties |-> TRUE, page |-> s.realmId]) EXCEPT !.class = "exotic"],
                       SymToStringTag, DataDesc(SV("WindowProperties"), FALSE, FALSE, TRUE))
      objects == <<agent, named>> \o ConcatMap(interfaces, LAMBDA x : WebInterfaceObjects(s, realm, x))
      s0 == [s EXCEPT !.objs = HeapAppendFrom(@, objects, 1), !.realm = realm, !.realms[s.realmId].intrinsics = realm]
      global == Intrinsic(s0, "GlobalObject")
      interface == IF scope = "Window" THEN scope ELSE scope \o "GlobalScope"
      \* The realm of a plain script has the host's setTimeout, which would hide a worker's inherited one.
      s1 == SetO(s0, global, [DropProp(O(s0, global), SV("setTimeout")) EXCEPT !.proto = Intrinsic(s0, "Web" \o interface \o "Prototype"), !.class = "immutableProto",
                                                   !.slots = [iface |-> interface, page |-> s.realmId, listeners |-> <<>>, handlers |-> <<>>] @@ @])
      made == WebHideNames(WebInheritOwn(AddWebProperties(AddWebGlobals(s1, interfaces, 1, Len(interfaces)), members, 1, Len(members)), WebHeirs, 1), WebHiddenNames[scope])
      own == O(made, Intrinsic(made, "WebOwn" \o interface))
      errors == Intrinsic(made, "ErrorPrototype")
      stack == O(made, errors).slots
      s2 == IF "stackGet" \notin DOMAIN stack THEN made ELSE SetO(made, errors, PutProp(O(made, errors), SV("stack"), AccessorDesc(stack.stackGet, stack.stackSet, FALSE, TRUE)))
  IN SetO(s2, global, WebPutProps(O(s2, global), own, own.keys, 1))
\* Gives an interface's objects the [LegacyUnforgeable] properties of the interfaces above it.
WebInheritOwn(s, heirs, i) ==
  IF i > Len(heirs) THEN s ELSE
  LET own == Intrinsic(s, heirs[i][1])
      parent == O(s, Intrinsic(s, heirs[i][2]))
  IN WebInheritOwn(SetO(s, own, WebPutProps(O(s, own), parent, parent.keys, 1)), heirs, i + 1)
WebPutProps(o, from, keys, i) == IF i > Len(keys) THEN o ELSE WebPutProps(PutProp(o, keys[i], OrdinaryGetOwnProperty(from, keys[i])), from, keys, i + 1)
\* The state that a page starts in, whose realm no page changes.
\* What Worker.tla puts its own operators in the place of: a worker's tasks, the end of a page that keeps workers alive, and an exception
\* that a worker doesn't handle.
WebRunWorkerTask(s, task) == WebStopWhere("a worker without Worker.tla")
WebLeaveWorkers(s, id) == s
WebFailWorker(s, v, fields) == WebStopWhere("a worker without Worker.tla")
\* The same for service workers, once the agent's serving holds some: a request that one may answer, a task that waits for its
\* network, the end of a parser's work, an aborted fetch, and the steps of a promise.
WebServeNet(s, q) == [s |-> s, r |-> Absent]
WebServeHold(s, after, task) == WebStopWhere("a worker without Worker.tla")
WebServeParsed(s) == s
WebServeAborted(s, cell, reason) == s
WebServeWiped(s, key) == s
WebServeStep(s, m, data, args) == WebStopWhere("a worker without Worker.tla")
\* What a page has of service workers: controller, the number of the one that controls it, or 0, id, what its id as a client is made
\* of, workers and regs, its objects by their numbers, hub, its ServiceWorkerContainer, with queue, the messages for it, and isOpen,
\* whether they may come.
WebServedStart == [controller |-> 0, id |-> <<>>, workers |-> <<>>, regs |-> <<>>, hub |-> Null, queue |-> <<>>, isOpen |-> FALSE]
WebIsServed(s) == WebPage(s).served.controller # 0
\* Whether a script, a file's of a number that a page has or else a text, doesn't parse, which the program that has the page knows.
WebIsBroken(code, text) == FALSE
\* Where the lines and the functions of a script's file start, as [rows, parts, line, character], or Absent. rows has two units for each line,
\* parts is the [start, at] of each stretch of functions in the file and in the text of its functions, and line and character are where the
\* page's markup has the script.
WebPlaces(file) == Absent
WebRealmState == WebRealm(InitialState, "Window")
WebInitialState == WebStartDocument(WebRealmState)

\* The agent's web state.
WebAgent(s) == Obj(s.realms[1].intrinsics["WebAgent"])
WebState(s) == O(s, WebAgent(s)).slots
SetWebState(s, slots) == SetO(s, WebAgent(s), [O(s, WebAgent(s)) EXCEPT !.slots = slots @@ @])

\* Drops the layouts that the agent keeps, before something that they depend on changes.
WebUnlaid(s) == IF WebState(s).layouts = <<>> /\ WebState(s).styled = {} /\ WebState(s).laids = <<>> THEN s ELSE SetWebState(s, [layouts |-> <<>>, settled |-> {}, styled |-> {}, touched |-> {}, laids |-> <<>>])
\* The same before a change that leaves the rules of every style sheet as they are.
WebUnstyled(s) == IF WebState(s).layouts = <<>> /\ WebState(s).styled = {} THEN s ELSE SetWebState(s, [layouts |-> <<>>, settled |-> {}, styled |-> {}, touched |-> {}])
WebUnplaced(s) == IF WebState(s).layouts = <<>> /\ WebState(s).styled = {} THEN s ELSE WebUnsized(SetWebState(s, [layouts |-> <<>>, settled |-> {}]))
\* An animation that resizes a query container can change the styles in it (CSS Conditional 5, animated containers).
WebUnsized(s) ==
  LET state == WebState(s)
      left == {doc \in state.styled : IF doc \in DOMAIN state.laids THEN ~state.laids[doc].isSized ELSE TRUE}
  IN IF state.isStyling \/ left = state.styled THEN s ELSE SetWebState(s, [styled |-> left])
\* After a change that only affects the styles of an element and of what is in it: touched holds such elements, whose
\* documents stay in styled.
WebRestyled(before, after, element) ==
  LET was == WebState(before) IN
  IF was.styled = {} \/ was.hasFrames THEN WebUnstyled(after)
  ELSE SetWebState(after, [layouts |-> <<>>, settled |-> {}, styled |-> was.styled, laids |-> was.laids, touched |-> was.touched \cup {element}])
\* Keeps what an object made for a caller, which no layout depends on.
WebRemember(s, v, slots) == SetO(s, v, [O(s, v) EXCEPT !.slots = slots @@ @])
WebUnseenIfaces ==
  {"AbortController", "AbortSignal", "BroadcastChannel", "ByteLengthQueuingStrategy", "CSSUnitValue", "CountQueuingStrategy", "EventSource", "FileReader", "Headers",
   "MessagePort", "Performance", "PerformanceLongAnimationFrameTiming", "PerformanceObserver", "PerformanceScriptTiming", "ReadableByteStreamController",
   "ReadableStream", "ReadableStreamBYOBReader", "ReadableStreamBYOBRequest", "ReadableStreamDefaultController", "ReadableStreamDefaultReader", "Request", "Response",
   "TextDecoder", "TransformStream", "TransformStreamDefaultController", "URL", "URLSearchParams", "WebSocket", "WritableStream", "WritableStreamDefaultController",
   "WritableStreamDefaultWriter", "XMLHttpRequest", "XMLHttpRequestUpload"}
\* What no layout depends on.
WebIsUnseen(slots) == "iface" \notin DOMAIN slots \/ "isDispatched" \in DOMAIN slots \/ (IF "iface" \in DOMAIN slots THEN slots.iface \in WebUnseenIfaces ELSE TRUE)
\* What changes no style that an element has without it.
WebIsMover(slots) == slots.iface \in {"Animation", "CSSAnimation", "CSSTransition", "KeyframeEffect", "DocumentTimeline", "ScrollTimeline", "ViewTimeline", "PointerTimeline"}
\* The nodes that a document's style rules can come from or depend on.
WebSheeters == {"HTMLStyleElement", "HTMLLinkElement", "HTMLBaseElement", "HTMLMetaElement", "SVGStyleElement", "SVGUseElement", "ProcessingInstruction"}
WebIsSheeter(s, node) == IF node = Null THEN FALSE ELSE LET slots == O(s, node).slots IN slots.iface \in WebSheeters \/ "shadow" \in DOMAIN slots
WebHoldsSheeter(s, node, root) == IF node = Null THEN FALSE ELSE IF WebIsSheeter(s, node) THEN TRUE ELSE WebHoldsSheeter(s, WebFollowing(s, node, root), root)
\* Whether a change of a node's slots leaves the rules of every style sheet as they are.
WebSparesSheets(s, node, was, slots) ==
  LET kinds == WebAncestors[was.iface]
      isMoved == "parent" \in DOMAIN slots
  IN CASE "shadow" \in DOMAIN slots \/ was.iface \in WebSheeters -> FALSE
       [] "Element" \in kinds \/ was.iface = "DocumentFragment" -> ~isMoved \/ ~WebHoldsSheeter(s, node, node)
       [] "CharacterData" \in kinds -> ~WebIsSheeter(s, was.parent) /\ (IF isMoved THEN ~WebIsSheeter(s, slots.parent) ELSE TRUE)
       [] OTHER -> FALSE
WebSetSlots(s, v, slots) ==
  LET o == O(s, v)
      Left == IF WebState(s).laids = <<>> THEN WebUnlaid(s) ELSE IF WebSparesSheets(s, v, o.slots, slots) THEN WebUnstyled(s) ELSE WebUnlaid(s)
  IN SetO(IF WebIsUnseen(o.slots) THEN s ELSE IF WebIsMover(o.slots) THEN WebUnplaced(s) ELSE Left, v, [o EXCEPT !.slots = slots @@ @])

\* The page of the current realm, and that of a document, which has a slot page, the index of its
\* realm, or 0 once no Window has it.
WebPageCell(s, id) == Obj(s.realms[id].intrinsics["WebAgent"])
WebPageAt(s, id) == O(s, WebPageCell(s, id)).slots
SetWebPageAt(s, id, slots) == WebUnlaid(NoteWebPageAt(s, id, slots))
WebPage(s) == WebPageAt(s, s.realmId)
SetWebPage(s, slots) == SetWebPageAt(s, s.realmId, slots)
\* Keeps what was measured of a page, which no layout depends on.
NoteWebPageAt(s, id, slots) == SetO(s, WebPageCell(s, id), [O(s, WebPageCell(s, id)) EXCEPT !.slots = slots @@ @])
NoteWebPage(s, slots) == NoteWebPageAt(s, s.realmId, slots)
WebPageOf(s, v) == LET slots == O(s, v).slots IN IF "page" \in DOMAIN slots THEN slots.page ELSE 0
WebIsActive(s, v) == WebPageOf(s, v) # 0
\* Whether the realm of a page that closed is gone, once nothing refers to it.
WebIsGone(s, id) == O(s, WebWindowAt(s, id)).class = "released"
WebWindowAt(s, id) == Obj(s.realms[id].intrinsics["GlobalObject"])
\* Runs an operation, whose result has a state s, in the realm of a page.
WebInPage(s, id, Run(_)) ==
  IF id \in {0, s.realmId} THEN Run(s) ELSE LET r == Run(EnterRealm(s, id)) IN [r EXCEPT !.s = EnterRealm(@, s.realmId)]
WebPageOfNode(s, node) == WebPageOf(s, O(s, node).slots.doc)
\* Runs an operation in the realm that made an object, or in the current one once that realm is gone.
WebInHome(s, v, Run(_)) ==
  LET home == WebHomeOf(s, v) IN IF home = s.realmId THEN Run(s) ELSE IF WebIsGone(s, home) THEN Run(s) ELSE WebInPage(s, home, Run)
\* The page whose realm made an ordinary object, which its prototype tells.
WebPageOfPlain(s, v) ==
  LET made == {id \in 1..Len(s.realms) : Intrinsic(EnterRealm(s, id), "ObjectPrototype") = O(s, v).proto} IN
  IF ~IsObject(v) THEN s.realmId ELSE IF s.realmId \in made \/ made = {} THEN s.realmId ELSE CHOOSE id \in made : TRUE
\* The page of the realm that a callback is of. Web IDL §3.1 gives a proxy one, which matters where its target can't tell.
WebPageOfCallback(s, callback) ==
  LET realm == GetFunctionRealm(s, callback)
      isProxy == IF IsObject(callback) THEN O(s, callback).class = "proxy" ELSE FALSE
  IN IF ~IsCallable(s, callback) THEN IF isProxy THEN O(s, callback).slots.realm ELSE WebPageOfPlain(s, callback)
     ELSE IF ~IsAbrupt(realm) THEN Val(realm) ELSE IF isProxy THEN O(s, callback).slots.realm ELSE s.realmId
