\* Geolocation. The host can't tell where it is, so a position comes only from a driver, which sets the agent's place: Absent, an error's code, or
\* a function from names to script values. Its placing lists the watches, each [geo, success, failure, isHurried, id].
Navigator_get_geolocation(s, this) == WebSame(s, this, "geolocation", "Geolocation", [realm |-> WebHomeOf(s, this), nextWatch |-> 1])
GeoWatchHas(s, watch) == watch.id = 0 \/ (\E i \in DOMAIN WebState(s).placing : WebState(s).placing[i].geo = watch.geo /\ WebState(s).placing[i].id = watch.id)
GeoDrop(s, geo, id) == SetWebState(s, [placing |-> SelectSeq(WebState(s).placing, LAMBDA one : one.geo # geo \/ one.id # id)])
\* Tells a callback, in a task of its own page.
GeoTell(s, callback, step, watch, value) ==
  WebInPage(s, WebPageOfCallback(s, callback), LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "place", step |-> step, watch |-> watch, callback |-> callback, value |-> value])).s
GeoFail(s, watch, code) == IF watch.failure = Null THEN s ELSE GeoTell(s, watch.failure, "error", watch, code)
GeoAsk(s, watch) ==
  LET id == WebHomeOf(s, watch.geo)
      use == PolicyUse(s, id, N("geolocation"))
      isBarred == ~use.v \/ ~WebInPage(s, id, LAMBDA t : [s |-> t, v |-> WebIsSecure(t)]).v
  IN IF isBarred THEN GeoFail(GeoDrop(use.s, watch.geo, watch.id), watch, 1) ELSE IF DeviceIsHidden(s, id) THEN use.s
     ELSE WebInPage(use.s, id, LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "place", step |-> "ask", watch |-> watch])).s
GeoFind(s, watch) ==
  LET id == WebHomeOf(s, watch.geo)
      place == WebState(s).place
  IN IF ~GeoWatchHas(s, watch) THEN s ELSE IF ~PermissionIsGiven(s, id, N("geolocation")) THEN GeoFail(GeoDrop(s, watch.geo, watch.id), watch, 1)
     ELSE IF place.code = 2 /\ watch.isHurried THEN GeoFail(s, watch, 3) ELSE IF place.code # 0 THEN GeoFail(s, watch, place.code) ELSE GeoTell(s, watch.success, "found", watch, [at |-> SystemTime(s), data |-> place.data])
GeoRunTask(s, task) ==
  LET watch == task.watch
      home == WebHomeOf(s, watch.geo)
      Found(t) ==
        LET coords == WebAlloc(t, "GeolocationCoordinates", task.value.data)
            position == WebAlloc(coords.s, "GeolocationPosition", [coords |-> coords.v, timestamp |-> Num(task.value.at)])
        IN position
      Failed(t) == WebAlloc(t, "GeolocationPositionError", [code |-> IntV(task.value), message |-> GeoMessages[task.value]])
      made == IF task.step = "found" THEN WebInPage(s, home, Found) ELSE WebInPage(s, home, Failed)
      r == WebLeaveScript(Call(WebEnterCallback(made.s, task.callback, IF task.step = "found" THEN N("PositionCallback") ELSE N("PositionErrorCallback")), task.callback, Undefined, <<made.v>>))
  IN IF task.step = "ask" THEN GeoFind(s, watch) ELSE IF r.c.type = "throw" THEN WebReportFor(r.s, task.callback, r.c.value) ELSE r.s
GeoMessages == <<SV("User denied Geolocation"), SV("Position unavailable"), SV("Timeout expired")>>
GeoWatch(this, a, id) == [geo |-> this, success |-> a[1], failure |-> a[2], isHurried |-> NumIsZero(a[3]["timeout"].value), id |-> id]
Geolocation_getCurrentPosition(s, this, a) ==
  LET watch == GeoWatch(this, a, 0) IN Ok(IF DeviceIsLive(s, WebHomeOf(s, this)) THEN GeoAsk(s, watch) ELSE GeoFail(s, watch, 2), Undefined)
Geolocation_watchPosition(s, this, a) ==
  LET id == O(s, this).slots.nextWatch
      watch == GeoWatch(this, a, id)
      s1 == SetWebState(SetSlots(s, this, [nextWatch |-> id + 1]), [placing |-> Append(WebState(s).placing, watch)])
  IN IF DeviceIsLive(s, WebHomeOf(s, this)) THEN Ok(GeoAsk(s1, watch), IntV(id)) ELSE Ok(GeoFail(s, watch, 2), IntV(0))
Geolocation_clearWatch(s, this, a) == Ok(IF \E i \in DOMAIN WebState(s).placing : IntV(WebState(s).placing[i].id) = a[1] THEN GeoDrop(s, this, NumToInt(a[1].value)) ELSE s, Undefined)
WebSlots_GeolocationPosition == {"coords", "timestamp"}
WebSlots_GeolocationCoordinates == {"accuracy", "latitude", "longitude", "altitude", "altitudeAccuracy", "heading", "speed"}
WebSlots_GeolocationPositionError == {"code", "message"}
\* What a driver sets (Geolocation §6.8), and tells every watch of a page that's shown.
GeoSet(s, place) ==
  LET Tell(t, watch) ==
        LET id == WebHomeOf(t, watch.geo) IN
        IF ~DeviceIsLive(t, id) THEN t ELSE IF DeviceIsHidden(t, id) THEN t ELSE WebInPage(t, id, LAMBDA u : WebAddTimer(u, NumFromInt(0), [kind |-> "place", step |-> "ask", watch |-> watch])).s
      s1 == SetWebState(s, [place |-> place])
  IN WebFold(Tell, s1, WebState(s1).placing)

\* Compute Pressure. The host's processor has little to do, unless a driver sets the agent's pressure, [isOn, state]. Its
\* pressing lists the observers that wait for it. An observer's slots are pending, the promise of its last observe(), interval, list and last,
\* its last record's state and time.
PressureNow(s) == IF WebState(s).pressure = Absent THEN [isOn |-> TRUE, state |-> N("nominal")] ELSE WebState(s).pressure
PressureObserver_new(s, this, a) == Ok(SetSlots(s, this, [callback |-> a[1], realm |-> s.realmId, pending |-> Absent, interval |-> PosZero, list |-> <<>>, last |-> Absent, isLate |-> FALSE]), this)
PressureObserver_get_knownSources(s, this) == WebKeptArray(s, Intrinsic(s, "GlobalObject"), "knownSources", <<SV("cpu")>>)
PressureObserver_observe(s, this, a) ==
  LET id == O(s, this).slots.realm
      owner == DeviceOwner(s, id)
      use == PolicyUse(s, owner, N("compute-pressure"))
      promise == StreamNewPromise(use.s)
      s1 == SetSlots(promise.s, this, [interval |-> a[2]["sampleInterval"].value, pending |-> promise.v])
  IN IF ~DeviceIsLive(s, id) THEN LockRefused(s, "NotSupportedError") ELSE IF ~use.v THEN LockRefused(use.s, "NotAllowedError")
     ELSE Ok(WebAddTimer(s1, NumFromInt(0), [kind |-> "pressure", step |-> "start", observer |-> this, promise |-> promise.v]).s, promise.v)
PressureStop(s, this) ==
  LET pending == O(s, this).slots.pending
      e == WebException(s, "AbortError", WebExceptionNames["AbortError"])
      s1 == IF pending = Absent THEN s ELSE IF StreamIsPending(s, pending) THEN StreamReject(e.s, pending, e.v) ELSE s
  IN SetWebState(SetSlots(s1, this, [pending |-> Absent, list |-> <<>>, last |-> Absent]), [pressing |-> SelectSeq(WebState(s).pressing, LAMBDA one : one # this)])
PressureObserver_unobserve(s, this, a) == Ok(PressureStop(s, this), Undefined)
PressureObserver_disconnect(s, this, a) == Ok(PressureStop(s, this), Undefined)
PressureObserver_takeRecords(s, this, a) == CreateArrayFromList(SetSlots(s, this, [list |-> <<>>]), O(s, this).slots.list)
WebSlots_PressureRecord == {"source", "state", "time"}
\* Takes the source's sample for one observer (§9.2). One that comes sooner than the observer wants it waits until then.
PressureTake(s, this) ==
  LET slots == O(s, this).slots
      source == PressureNow(s)
      now == WebInPage(s, slots.realm, LAMBDA t : [s |-> t, v |-> WebNowNumber(t)]).v
      wait == IF slots.last = Absent THEN PosZero ELSE NumSub(slots.interval, NumSub(now, slots.last.at))
      isNews == IF slots.last = Absent THEN TRUE ELSE ~NumIsZero(slots.interval) \/ slots.last.state # source.state
      Make(t) == WebAlloc(t, "PressureRecord", [source |-> SV("cpu"), state |-> Str(source.state), time |-> Num(now)])
      made == WebInPage(s, slots.realm, Make)
      s1 == SetSlots(made.s, this, [list |-> Append(slots.list, made.v), last |-> [state |-> source.state, at |-> now]])
      Later(t, delay, step) == WebInPage(t, slots.realm, LAMBDA u : WebAddTimer(u, delay, [kind |-> "pressure", step |-> step, observer |-> this])).s
  IN IF source.state = Absent \/ ~DeviceIsLive(s, slots.realm) THEN s ELSE IF ~DeviceHasFocus(s, slots.realm) THEN s
     ELSE IF NumLess(PosZero, wait) THEN IF slots.isLate THEN s ELSE Later(SetSlots(s, this, [isLate |-> TRUE]), wait, "take")
     ELSE IF ~isNews THEN s ELSE Later(s1, PosZero, "tell")
PressureRunTask(s, task) ==
  LET this == task.observer
      slots == O(s, this).slots
      e == WebException(s, "NotSupportedError", WebExceptionNames["NotSupportedError"])
      others == SelectSeq(WebState(s).pressing, LAMBDA one : one # this)
      s1 == SetSlots(s, this, [list |-> <<>>])
      list == CreateArrayFromList(s1, slots.list)
      r == WebLeaveScript(Call(WebEnterCallback(list.s, slots.callback, N("PressureUpdateCallback")), slots.callback, this, <<Val(list), this>>))
      isWatching == \E i \in DOMAIN WebState(s).pressing : WebState(s).pressing[i] = this
  IN CASE task.step = "start" ->
            IF ~StreamIsPending(s, task.promise) THEN s ELSE IF ~PressureNow(s).isOn THEN StreamReject(e.s, task.promise, e.v)
            ELSE PressureTake(StreamResolve(SetWebState(s, [pressing |-> Append(others, this)]), task.promise, Undefined), this)
       [] task.step = "take" -> IF isWatching THEN PressureTake(SetSlots(s, this, [isLate |-> FALSE]), this) ELSE SetSlots(s, this, [isLate |-> FALSE])
       [] task.step = "tell" -> IF slots.list = <<>> THEN s ELSE IF r.c.type = "throw" THEN WebReportFor(r.s, slots.callback, r.c.value) ELSE r.s

\* What a driver sets on the host. A command is a completion, whose exception refuses it.
HostFields(s, v, keys) ==
  LET Read(key) == LET got == Get(s, v, key) IN IF IsAbrupt(got) THEN Undefined ELSE Val(got)
      shown == {i \in DOMAIN keys : IF v.type = "object" THEN Read(keys[i][2]) # Undefined ELSE FALSE}
  IN [name \in {keys[i][1] : i \in shown} |-> Read(keys[CHOOSE i \in shown : keys[i][1] = name][2])]
HostSensorKeys ==
  <<<<"connected", SV("connected")>>, <<"supported", SV("supported")>>, <<"minSamplingFrequency", SV("minSamplingFrequency")>>, <<"maxSamplingFrequency", SV("maxSamplingFrequency")>>, <<"x", SV("x")>>, <<"y", SV("y")>>, <<"z", SV("z")>>,
    <<"xBias", SV("xBias")>>, <<"yBias", SV("yBias")>>, <<"zBias", SV("zBias")>>, <<"alpha", SV("alpha")>>, <<"beta", SV("beta")>>, <<"gamma", SV("gamma")>>, <<"illuminance", SV("illuminance")>>,
    <<"distance", SV("distance")>>, <<"max", SV("max")>>, <<"width", SV("width")>>, <<"height", SV("height")>>>>
HostPlaceKeys ==
  <<<<"latitude", SV("latitude")>>, <<"longitude", SV("longitude")>>, <<"accuracy", SV("accuracy")>>, <<"altitude", SV("altitude")>>, <<"altitudeAccuracy", SV("altitudeAccuracy")>>, <<"heading", SV("heading")>>, <<"speed", SV("speed")>>>>
\* A cookie as WebDriver §14 serializes it, which has a SameSite cookie without a known value be Lax.
HostCookie(s, cookie) ==
  LET site == IF cookie.site = N("none") THEN SV("None") ELSE IF cookie.site = N("strict") THEN SV("Strict") ELSE SV("Lax")
      until == IF cookie.expires = Absent THEN <<>> ELSE <<<<SV("expiry"), Num(MathFloor(NumDivide(cookie.expires, NumFromInt(1000))))>>>>
      Text(bytes) == Str(WebUtf8Decode(bytes))
  IN WebRecord(s, <<<<SV("name"), Text(cookie.name)>>, <<SV("value"), Text(cookie.value)>>, <<SV("path"), Text(cookie.path)>>, <<SV("domain"), Text(cookie.host)>>,
                    <<SV("secure"), Bool(cookie.isSecure)>>, <<SV("httpOnly"), Bool(cookie.isHttpOnly)>>>> \o until \o <<<<SV("sameSite"), site>>>>)
HostCookies(s) ==
  LET made == WebFold(LAMBDA acc, cookie : LET one == HostCookie(acc.s, cookie) IN [s |-> one.s, v |-> Append(acc.v, one.v)], [s |-> s, v |-> <<>>], WebCookies(s, WebOriginUrl(s))) IN CreateArrayFromList(made.s, made.v)
HostNamedCookie(s, name) ==
  LET found == SelectSeq(WebCookies(s, WebOriginUrl(s)), LAMBDA cookie : WebUtf8Decode(cookie.name) = name)
      one == HostCookie(s, found[1])
  IN IF found = <<>> THEN Ok(s, Null) ELSE Ok(one.s, one.v)
HostAct(s, id, key, name, state, data) ==
  LET fields == HostFields(s, data, HostSensorKeys)
      place == HostFields(s, data, HostPlaceKeys)
      still == IF "speed" \in DOMAIN place THEN place["speed"] = IntV(0) ELSE FALSE
      spot == (IF still THEN [heading |-> Null] ELSE [other \in {} |-> Null]) @@ place @@ [accuracy |-> IntV(1), altitude |-> Null, altitudeAccuracy |-> Null, heading |-> Null, speed |-> Null]
      source == WebState(s).pressure
      isPress == name = N("cpu")
  IN CASE key = N("permission") -> IF state \notin {N("granted"), N("denied"), N("prompt")} THEN ThrowTypeError(s) ELSE Ok(PermissionSet(s, id, name, state), Undefined)
       [] key = N("cookies") -> WebInPage(s, id, HostCookies)
       [] key = N("cookie") -> WebInPage(s, id, LAMBDA t : HostNamedCookie(t, name))
       [] key = N("sketch") -> SketchOf(s, id)
       [] key = N("role") -> RoleTold(s, data)
       [] key = N("label") -> RoleNameTold(s, data)
       [] key \in {N("checked"), N("pressed")} -> RoleStateTold(s, data, key)
       [] key = N("below") -> RoleBelowTold(s, data)
       [] key = N("above") -> RoleAboveTold(s, data)
       [] key = N("dropCookies") -> WebInPage(s, id, LAMBDA t : LET dropped == WebCookies(t, WebOriginUrl(t)) IN Ok(SetWebState(t, [cookies |-> SelectSeq(WebState(t).cookies, LAMBDA cookie : ~\E i \in DOMAIN dropped : dropped[i] = cookie)]), Undefined))
       [] key = N("createSensor") -> SensorMake(s, name, fields)
       [] key = N("updateSensor") -> SensorUpdate(s, name, fields)
       [] key = N("removeSensor") -> SensorDrop(s, name)
       [] key = N("tellSensor") -> SensorTell(s, name)
       [] key = N("posture") -> IF name \notin {N("continuous"), N("folded")} THEN ThrowTypeError(s) ELSE Ok(DevicePostureSet(s, name), Undefined)
       [] key = N("creases") -> CreaseSet(s, id, state)
       [] key = N("turn") -> Ok(TurnHold(s, id, name, state), Undefined)
       [] key = N("minimize") -> LET rect == ShowRect(s, id) IN Ok(ShowWindow(rect.s, id, TRUE), Val(rect))
       [] key = N("window") -> ShowAt(s, id, fields)
       [] key = N("place") -> Ok(GeoSet(s, [code |-> CASE name = N("position") -> 0 [] name = N("denied") -> 1 [] name = N("timeout") -> 3 [] OTHER -> 2, data |-> spot]), Undefined)
       [] key = N("createPressure") ->
            IF ~isPress \/ source # Absent THEN ThrowTypeError(s) ELSE Ok(SetWebState(s, [pressure |-> [isOn |-> IF "supported" \in DOMAIN fields THEN fields["supported"] = True ELSE TRUE, state |-> Absent]]), Undefined)
       [] key = N("updatePressure") ->
            IF ~isPress \/ source = Absent \/ state \notin {N("nominal"), N("fair"), N("serious"), N("critical")} THEN ThrowTypeError(s)
            ELSE LET s1 == SetWebState(s, [pressure |-> [source EXCEPT !.state = state]]) IN Ok(WebFold(PressureTake, s1, WebState(s1).pressing), Undefined)
       [] key = N("removePressure") -> IF ~isPress \/ source = Absent THEN ThrowTypeError(s) ELSE Ok(SetWebState(s, [pressure |-> Absent]), Undefined)
       [] key = N("pick") -> Ok(IF name = <<>> THEN SetWebState(s, [pick |-> [names |-> <<>>]]) ELSE PickChoose(s, id, name, state), Undefined)
       [] key = N("payment") -> Ok(SetWebState(s, [till |-> [WebState(s).till EXCEPT !.mode = state]]), Undefined)
       [] key = N("access") -> Ok(SetWebState(s, [isGuarded |-> state = N("blocked")]), Undefined)
       [] key = N("provider") -> IdpDrive(s, name, state)
       [] key = N("wallet") -> WalletDrive(s, id, name, state, data)
       [] key \in {N("addAuthenticator"), N("dropAuthenticator"), N("addCredential"), N("credentials"), N("dropCredential"), N("dropCredentials"), N("verifyUser"), N("changeCredential")} -> AuthnDrive(s, key, name, state, data)
       [] OTHER -> WebStopWhere("a driver's command that it doesn't know")
