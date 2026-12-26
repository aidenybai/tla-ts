\* Permissions. The agent's grants are what the user set, each <<origin of the page at the top, name, state>>. The user turns down what a page
\* asks for without a grant, and that sets nothing. A page's statuses are its PermissionStatus objects.
PermissionNames ==
  {N("accelerometer"), N("ambient-light-sensor"), N("background-fetch"), N("background-sync"), N("bluetooth"), N("bluetooth-le-scan"), N("camera"), N("captured-surface-control"), N("clipboard-read"), N("clipboard-write"), N("display-capture"),
   N("geolocation"), N("gyroscope"), N("idle-detection"), N("local-fonts"), N("local-network"), N("local-network-access"), N("loopback-network"), N("magnetometer"), N("microphone"), N("midi"), N("nfc"), N("notifications"), N("persistent-storage"),
   N("periodic-background-sync"), N("push"), N("screen-wake-lock"), N("speaker-selection"), N("storage-access"), N("top-level-storage-access"), N("usb"), N("web-app-installation"), N("window-management"), N("xr-spatial-tracking")}
PermissionKey(s, id, name) == IF name = N("storage-access") THEN AccessKey(s, id) ELSE WebWriteOrigin(NavOriginAt(s, WebTopPage(s, id)))
\* The state of a page's permission for a feature (§4.1), as units.
\* The host gives every page its motion sensors and background sync, as Chrome does. A page that may
\* show notifications gets push messages too, unless the user says otherwise.
PermissionAt(s, id, name) ==
  LET kept == SelectSeq(WebState(s).grants, LAMBDA grant : grant[1] = PermissionKey(s, id, name) /\ grant[2] = name)
      isWide == name \in {N("local-network"), N("loopback-network")} /\ kept = <<>>
      isShared == name = N("push") /\ kept = <<>>
      isBarred == ~WebInPage(s, id, LAMBDA t : [s |-> t, v |-> WebIsSecure(t)]).v \/ (IF name \in Range(PolicyFeatures) THEN ~PolicyAllows(s, id, name) ELSE FALSE)
  IN IF isBarred THEN N("denied") ELSE IF isShared THEN PermissionAt(s, id, N("notifications")) ELSE IF isWide THEN PermissionAt(s, id, N("local-network-access")) ELSE IF kept = <<>> THEN IF name \in {N("accelerometer"), N("gyroscope"), N("magnetometer"), N("background-sync")} THEN N("granted") ELSE N("prompt") ELSE kept[1][3]
PermissionState(s, name) == LET state == PermissionAt(s, s.realmId, name) IN Str(IF name = N("storage-access") /\ state = N("denied") THEN N("prompt") ELSE state)
\* Whether the user lets a page use a feature that it asks for.
PermissionIsGiven(s, id, name) == PermissionAt(s, id, name) = N("granted")
PermissionSet(s, id, name, state) ==
  LET key == PermissionKey(s, id, name)
      others == SelectSeq(WebState(s).grants, LAMBDA grant : grant[1] # key \/ grant[2] # name)
      s1 == SetWebState(s, [grants |-> IF state = N("prompt") THEN others ELSE Append(others, <<key, name, state>>)])
      Tell(t, status) ==
        LET slots == O(t, status).slots
            now == PermissionState(t, name)
        IN IF slots.name.value # name \/ slots.state = now THEN t ELSE DeviceFireLater(SetSlots(t, status, [state |-> now]), status, N("change"))
      In(t, one) == IF WebPageAt(t, one).isClosed THEN t ELSE WebInPage(t, one, LAMBDA u : [s |-> WebFold(Tell, u, WebPage(u).statuses)]).s
  IN WebFold(In, s1, [i \in 1..Len(s.realms) |-> i] \o <<>>)
\* The name that a descriptor gives, once its other members are read, as a completion.
PermissionNameOf(s, given) ==
  LET Named(state) == LET v == Get(state, given, SV("name")) IN IF IsAbrupt(v) THEN v ELSE IF Val(v) = Undefined THEN ThrowTypeError(v.s) ELSE ToStr(v.s, Val(v))
      root == Named(s)
      typed == Named(root.s)
      extra == Get(typed.s, given, PermissionExtras[Val(root).value])
  IN IF IsAbrupt(root) THEN root ELSE IF Val(root).value \notin PermissionNames THEN ThrowTypeError(root.s) ELSE IF IsAbrupt(typed) THEN typed
     ELSE IF Val(root).value \in DOMAIN PermissionExtras THEN IF IsAbrupt(extra) THEN extra ELSE Ok(extra.s, Val(root)) ELSE Ok(typed.s, Val(root))
\* The interface that tells of a permission.
PermissionInterface(name) ==
  CASE name = N("bluetooth") -> "BluetoothPermissionResult" [] name = N("bluetooth-le-scan") -> "BluetoothLEScanPermissionResult" [] name = N("usb") -> "USBPermissionResult" [] OTHER -> "PermissionStatus"
PermissionAnswer(s, this, given, Act(_, _)) ==
  LET read == PermissionNameOf(s, given)
      acted == Act(read.s, Val(read).value)
      promise == StreamNewPromise(acted)
      status == WebAlloc(promise.s, PermissionInterface(Val(read).value), [listeners |-> <<>>, handlers |-> <<>>, name |-> Val(read), state |-> PermissionState(acted, Val(read).value)])
      kept == SetWebPage(status.s, [statuses |-> Append(WebPage(status.s).statuses, status.v)])
  IN IF WebPageAt(s, WebHomeOf(s, this)).isClosed THEN WebPromise(WebThrow(s, "InvalidStateError")) ELSE IF IsAbrupt(read) THEN WebPromise(read)
     ELSE Ok(DeviceAfter(kept, promise.v, status.v), promise.v)
Permissions_query(s, this, a) == PermissionAnswer(s, this, a[1], LAMBDA t, name : t)
Permissions_request(s, this, a) == PermissionAnswer(s, this, a[1], LAMBDA t, name : t)
Permissions_revoke(s, this, a) == PermissionAnswer(s, this, a[1], LAMBDA t, name : PermissionSet(t, t.realmId, name, N("prompt")))
PermissionStatus_get_state(s, this) == Ok(s, O(s, this).slots.state)
PermissionStatus_get_name(s, this) == Ok(s, O(s, this).slots.name)
BluetoothPermissionResult_get_devices(s, this) == WebKeptArray(s, this, "devices", <<>>)
USBPermissionResult_get_devices(s, this) == WebKeptArray(s, this, "devices", <<>>)
BluetoothLEScanPermissionResult_get_scans(s, this) == WebKeptArray(s, this, "scans", <<>>)
WebSlots_BluetoothPermissionResult == {"devices"}
WebSlots_USBPermissionResult == {"devices"}
WebSlots_BluetoothLEScanPermissionResult == {"scans"}
