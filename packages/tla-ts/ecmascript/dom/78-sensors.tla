\* Generic Sensor and the sensors that build on it. The host has no sensors of its own, only the virtual ones that a driver makes. The agent's
\* sensors holds them by type, each [isOn, least, most, reading, at], with reading Absent or a function from keys to numbers and at the
\* clock's time then. A Sensor's slots are mode, its state; kind, its interface; frequency and firedAt, Absent at first; and isPending.
SensorTypes ==
  [Accelerometer |-> [type |-> N("accelerometer"), names |-> <<N("accelerometer")>>], LinearAccelerationSensor |-> [type |-> N("linear-acceleration"), names |-> <<N("accelerometer")>>],
   GravitySensor |-> [type |-> N("gravity"), names |-> <<N("accelerometer")>>], Gyroscope |-> [type |-> N("gyroscope"), names |-> <<N("gyroscope")>>],
   Magnetometer |-> [type |-> N("magnetometer"), names |-> <<N("magnetometer")>>], UncalibratedMagnetometer |-> [type |-> N("uncalibrated-magnetometer"), names |-> <<N("magnetometer")>>],
   AbsoluteOrientationSensor |-> [type |-> N("absolute-orientation"), names |-> <<N("accelerometer"), N("gyroscope"), N("magnetometer")>>],
   RelativeOrientationSensor |-> [type |-> N("relative-orientation"), names |-> <<N("accelerometer"), N("gyroscope")>>],
   AmbientLightSensor |-> [type |-> N("ambient-light"), names |-> <<N("ambient-light-sensor")>>], ProximitySensor |-> [type |-> N("proximity"), names |-> <<N("proximity-sensor")>>]]
SensorKeys ==
  (N("accelerometer") :> <<"x", "y", "z">>) @@ (N("linear-acceleration") :> <<"x", "y", "z">>) @@ (N("gravity") :> <<"x", "y", "z">>) @@ (N("gyroscope") :> <<"x", "y", "z">>) @@ (N("magnetometer") :> <<"x", "y", "z">>)
  @@ (N("uncalibrated-magnetometer") :> <<"x", "y", "z", "xBias", "yBias", "zBias">>) @@ (N("absolute-orientation") :> <<"alpha", "beta", "gamma">>) @@ (N("relative-orientation") :> <<"alpha", "beta", "gamma">>)
  @@ (N("ambient-light") :> <<"illuminance">>) @@ (N("proximity") :> <<"distance", "max">>)
SensorNew(s, this, kind, options) ==
  LET names == SensorTypes[kind].names
      Try(acc, name) == IF ~acc.v THEN acc ELSE PolicyUse(acc.s, s.realmId, name)
      use == WebFold(Try, [s |-> s, v |-> TRUE], names)
  IN IF ~use.v THEN WebThrow(use.s, "SecurityError")
     ELSE Ok(SetSlots(use.s, this, DeviceTarget @@ [mode |-> "idle", kind |-> kind, isPending |-> FALSE, firedAt |-> Absent, realm |-> s.realmId, isUpright |-> IF "referenceFrame" \in DOMAIN options THEN options["referenceFrame"] = SV("screen") ELSE FALSE, frequency |-> IF "frequency" \in DOMAIN options THEN options["frequency"].value ELSE NumFromInt(60)]), this)
Accelerometer_new(s, this, a) == SensorNew(s, this, "Accelerometer", a[1])
LinearAccelerationSensor_new(s, this, a) == SensorNew(s, this, "LinearAccelerationSensor", a[1])
GravitySensor_new(s, this, a) == SensorNew(s, this, "GravitySensor", a[1])
Gyroscope_new(s, this, a) == SensorNew(s, this, "Gyroscope", a[1])
Magnetometer_new(s, this, a) == SensorNew(s, this, "Magnetometer", a[1])
UncalibratedMagnetometer_new(s, this, a) == SensorNew(s, this, "UncalibratedMagnetometer", a[1])
AbsoluteOrientationSensor_new(s, this, a) == SensorNew(s, this, "AbsoluteOrientationSensor", a[1])
RelativeOrientationSensor_new(s, this, a) == SensorNew(s, this, "RelativeOrientationSensor", a[1])
AmbientLightSensor_new(s, this, a) == SensorNew(s, this, "AmbientLightSensor", a[1])
ProximitySensor_new(s, this, a) == SensorNew(s, this, "ProximitySensor", a[1])
SensorTypeOf(s, this) == SensorTypes[O(s, this).slots.kind].type
SensorOfType(s, type) == IF type \in DOMAIN WebState(s).sensors THEN WebState(s).sensors[type] ELSE Absent
SensorPut(s, type, sensor) == SetWebState(s, [sensors |-> (type :> sensor) @@ WebState(s).sensors])
SensorTask(s, this, step) == WebInPage(s, O(s, this).slots.realm, LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "sensor", step |-> step, sensor |-> this])).s
Sensor_start(s, this, a) == Ok(IF O(s, this).slots.mode # "idle" THEN s ELSE SensorTask(SetSlots(s, this, [mode |-> "activating"]), this, "connect"), Undefined)
Sensor_stop(s, this, a) == Ok(IF O(s, this).slots.mode = "idle" THEN s ELSE SensorFree(SetSlots(s, this, [mode |-> "idle", isPending |-> FALSE, firedAt |-> Absent]), this), Undefined)
\* What's left where a sensor stops: a virtual one that no sensor reads from forgets its reading.
SensorFree(s, this) ==
  LET type == SensorTypeOf(s, this)
      others == SelectSeq(WebState(s).sensing, LAMBDA one : one # this)
      virtual == SensorOfType(s, type)
      s1 == SetWebState(s, [sensing |-> others])
      id == O(s, this).slots.realm
      IsLike(one) == SensorTypeOf(s, one) = type
      sensed == WebPageAt(s, id).sensed
      s2 == IF type \notin DOMAIN sensed \/ (\E i \in DOMAIN others : IsLike(others[i]) /\ O(s, others[i]).slots.realm = id) THEN s1 ELSE SetWebPageAt(s1, id, [sensed |-> [other \in DOMAIN sensed \ {type} |-> sensed[other]]])
  IN IF virtual = Absent \/ (\E i \in DOMAIN others : IsLike(others[i])) THEN s2 ELSE SensorPut(s2, type, [virtual EXCEPT !.reading = Absent])
SensorFail(s, this, name) ==
  LET e == WebException(s, name, WebExceptionNames[name]) IN WebFireWith(SensorFree(SetSlots(e.s, this, [mode |-> "idle"]), this), this, "SensorErrorEvent", N("error"), [error |-> e.v]).s
SensorRunTask(s, task) ==
  LET this == task.sensor
      ticked == WebClockTick(s)
      slots == O(s, this).slots
      type == SensorTypeOf(s, this)
      names == SensorTypes[slots.kind].names
      virtual == SensorOfType(s, type)
      isOn == IF virtual = Absent THEN FALSE ELSE virtual.isOn
      isDenied == \E i \in DOMAIN names : names[i] \in PermissionNames /\ (IF names[i] \in PermissionNames THEN ~PermissionIsGiven(s, slots.realm, names[i]) ELSE FALSE)
      activated == WebFire(SetSlots(s, this, [mode |-> "activated"]), this, N("activate")).s
  IN CASE task.step = "connect" ->
            IF slots.mode # "activating" THEN s ELSE IF isDenied THEN SensorFail(s, this, "NotAllowedError") ELSE IF ~isOn THEN SensorFail(s, this, "NotReadableError")
            ELSE SensorTask(SetWebState(s, [sensing |-> Append(WebState(s).sensing, this)]), this, "activate")
       [] task.step = "activate" -> IF slots.mode # "activating" THEN s ELSE IF SensorSeen(activated, this) = Absent THEN activated ELSE SensorTask(activated, this, "read")
       [] task.step = "read" -> IF slots.mode # "activated" \/ SensorSeen(s, this) = Absent THEN s
                                ELSE WebFire(SetSlots(ticked, this, [isPending |-> FALSE, firedAt |-> SensorSeen(s, this).at]), this, N("reading")).s
\* A number to the nearest multiple of a step, half of which rounds up.
SensorNearest(num, step) == NumMul(MathRound(NumDiv(num, step)), step)
SensorTenth(num) == NumDiv(MathRound(NumMul(num, NumFromInt(10))), NumFromInt(10))
SensorShown(type, key, num) == IF type \in {N("accelerometer"), N("linear-acceleration"), N("gravity")} THEN SensorTenth(num) ELSE IF type = N("ambient-light") THEN SensorNearest(num, NumFromInt(50)) ELSE num
\* The latest reading that a sensor's page may know of, as [reading, at], or Absent. Its sensors of one type share it (§6.2).
SensorSeen(s, this) ==
  LET type == SensorTypeOf(s, this)
      sensed == WebPageAt(s, O(s, this).slots.realm).sensed
  IN IF type \in DOMAIN sensed THEN sensed[type] ELSE Absent
SensorReading(s, this) == LET seen == SensorSeen(s, this) IN IF O(s, this).slots.mode # "activated" \/ seen = Absent THEN Absent ELSE seen.reading
\* How far the screen that a sensor's readings are relative to is turned from the device (Accelerometer §6.4).
SensorTurn(s, this) == LET slots == O(s, this).slots IN IF slots.isUpright THEN TurnKnown(s, slots.realm)[2] ELSE 0
SensorGet(s, this, key) ==
  LET reading == SensorReading(s, this)
      turn == SensorTurn(s, this)
      Across(one, other, sign) == CASE turn = 0 -> reading[one] [] turn = 180 -> NumNeg(reading[one]) [] OTHER -> IF (turn = 90) = (sign = 1) THEN NumNeg(reading[other]) ELSE reading[other]
      value == CASE key = "x" -> Across("x", "y", 1) [] key = "y" -> Across("y", "x", -1) [] key = "xBias" -> Across("xBias", "yBias", 1) [] key = "yBias" -> Across("yBias", "xBias", -1) [] OTHER -> reading[key]
  IN Ok(s, IF reading = Absent THEN Null ELSE Num(SensorShown(SensorTypeOf(s, this), key, value)))
Sensor_get_activated(s, this) == Ok(s, Bool(O(s, this).slots.mode = "activated"))
Sensor_get_hasReading(s, this) == Ok(s, Bool(SensorReading(s, this) # Absent))
Sensor_get_timestamp(s, this) == Ok(s, IF SensorReading(s, this) = Absent THEN Null ELSE Num(NumSub(SensorSeen(s, this).at, NumFromInt(WebPageAt(s, O(s, this).slots.realm).born))))
Accelerometer_get_x(s, this) == SensorGet(s, this, "x")
Accelerometer_get_y(s, this) == SensorGet(s, this, "y")
Accelerometer_get_z(s, this) == SensorGet(s, this, "z")
Gyroscope_get_x(s, this) == SensorGet(s, this, "x")
Gyroscope_get_y(s, this) == SensorGet(s, this, "y")
Gyroscope_get_z(s, this) == SensorGet(s, this, "z")
Magnetometer_get_x(s, this) == SensorGet(s, this, "x")
Magnetometer_get_y(s, this) == SensorGet(s, this, "y")
Magnetometer_get_z(s, this) == SensorGet(s, this, "z")
UncalibratedMagnetometer_get_x(s, this) == SensorGet(s, this, "x")
UncalibratedMagnetometer_get_y(s, this) == SensorGet(s, this, "y")
UncalibratedMagnetometer_get_z(s, this) == SensorGet(s, this, "z")
UncalibratedMagnetometer_get_xBias(s, this) == SensorGet(s, this, "xBias")
UncalibratedMagnetometer_get_yBias(s, this) == SensorGet(s, this, "yBias")
UncalibratedMagnetometer_get_zBias(s, this) == SensorGet(s, this, "zBias")
AmbientLightSensor_get_illuminance(s, this) == SensorGet(s, this, "illuminance")
ProximitySensor_get_distance(s, this) == SensorGet(s, this, "distance")
ProximitySensor_get_max(s, this) == SensorGet(s, this, "max")
ProximitySensor_get_near(s, this) == LET reading == SensorReading(s, this) IN Ok(s, IF reading = Absent THEN Null ELSE Bool(~NumLess(reading["max"], reading["distance"])))
\* The quaternion of Tait-Bryan angles, and its rotation matrix (Orientation Sensor §7).
SensorQuaternion(reading) ==
  LET Half(key) == NumDiv(MatrixRadians(reading[key]), NumFromInt(2))
      cosZ == MathCos(Half("alpha"))
      sinZ == MathSin(Half("alpha"))
      cosX == MathCos(Half("beta"))
      sinX == MathSin(Half("beta"))
      cosY == MathCos(Half("gamma"))
      sinY == MathSin(Half("gamma"))
      Of3(one, two, three) == NumMul(NumMul(one, two), three)
  IN <<NumSub(Of3(sinX, cosY, cosZ), Of3(cosX, sinY, sinZ)), NumAdd(Of3(cosX, sinY, cosZ), Of3(sinX, cosY, sinZ)), NumAdd(Of3(cosX, cosY, sinZ), Of3(sinX, sinY, cosZ)), NumSub(Of3(cosX, cosY, cosZ), Of3(sinX, sinY, sinZ))>>
\* The quaternion of what a sensor reads, turned as the screen is.
SensorSpun(s, this) ==
  LET q == SensorQuaternion(SensorReading(s, this))
      half == MatrixRadians(NumDiv(NumFromInt(-SensorTurn(s, this)), NumFromInt(2)))
      Part(one, two, sign) == LET far == NumMul(q[two], MathSin(half)) IN NumAdd(NumMul(q[one], MathCos(half)), IF sign = 1 THEN far ELSE NumNeg(far))
  IN IF SensorTurn(s, this) = 0 THEN q ELSE <<Part(1, 2, 1), Part(2, 1, -1), Part(3, 4, 1), Part(4, 3, -1)>>
SensorMatrix(q) ==
  LET Two(i, k) == NumMul(NumMul(NumFromInt(2), q[i]), q[k])
      Less(one, two) == NumSub(NumSub(OneNum, one), two)
      zero == PosZero
  IN <<Less(Two(2, 2), Two(3, 3)), NumSub(Two(1, 2), Two(3, 4)), NumAdd(Two(1, 3), Two(2, 4)), zero, NumAdd(Two(1, 2), Two(3, 4)), Less(Two(1, 1), Two(3, 3)), NumSub(Two(2, 3), Two(1, 4)), zero,
       NumSub(Two(1, 3), Two(2, 4)), NumAdd(Two(2, 3), Two(1, 4)), Less(Two(1, 1), Two(2, 2)), zero, zero, zero, zero, OneNum>>
OrientationSensor_get_quaternion(s, this) ==
  LET reading == SensorReading(s, this)
      four == SensorSpun(s, this)
  IN IF reading = Absent THEN Ok(s, Null) ELSE WebFrozenArray(s, [i \in 1..4 |-> Num(four[i])])
OrientationSensor_populateMatrix(s, this, a) ==
  LET target == a[1]
      isArray == O(s, target).class = "typedArray"
      reading == SensorReading(s, this)
      matrix == SensorMatrix(SensorSpun(s, this))
      Put(t, i) == TypedArraySetElement(t, target, NumFromInt(i - 1), Num(matrix[i])).s
  IN IF (IF isArray THEN TypedArrayLength(s, target) < 16 ELSE FALSE) THEN ThrowTypeError(s) ELSE IF reading = Absent THEN WebThrow(s, "NotReadableError")
     ELSE Ok(IF isArray THEN WebFold(Put, s, [i \in 1..16 |-> i]) ELSE SetSlots(s, target, [m |-> matrix, is2D |-> FALSE]), Undefined)

\* The driver's virtual sensors (Generic Sensor §9). A command is a completion, whose exception refuses it.
SensorIsReal(v) == v.type = "number" /\ (IF v.type = "number" THEN NumIsFinite(v.value) ELSE FALSE)
SensorMake(s, type, given) ==
  LET least == IF "minSamplingFrequency" \in DOMAIN given THEN given["minSamplingFrequency"] ELSE IntV(1)
      most == IF "maxSamplingFrequency" \in DOMAIN given THEN given["maxSamplingFrequency"] ELSE IntV(60)
      isOn == IF "connected" \in DOMAIN given THEN given["connected"] = True ELSE TRUE
  IN IF type \notin DOMAIN SensorKeys \/ SensorOfType(s, type) # Absent \/ ~SensorIsReal(least) \/ ~SensorIsReal(most) THEN ThrowTypeError(s) ELSE IF NumLess(most.value, least.value) THEN ThrowTypeError(s)
     ELSE Ok(SensorPut(s, type, [isOn |-> isOn, least |-> least.value, most |-> most.value, reading |-> Absent, at |-> PosZero]), Undefined)
SensorDrop(s, type) ==
  IF type \notin DOMAIN SensorKeys THEN ThrowTypeError(s) ELSE LET sensors == WebState(s).sensors IN Ok(SetWebState(s, [sensors |-> [other \in DOMAIN sensors \ {type} |-> sensors[other]]]), Undefined)
SensorTell(s, type) ==
  LET virtual == SensorOfType(s, type)
      own == SelectSeq(WebState(s).sensing, LAMBDA one : SensorTypeOf(s, one) = type)
      asked == WebFold(LAMBDA most, one : MathMax2(most, O(s, one).slots.frequency), virtual.least, own)
      told == WebRecord(s, <<<<SV("requestedSamplingFrequency"), Num(IF own = <<>> THEN PosZero ELSE MathMin2(asked, virtual.most))>>>>)
  IN IF virtual = Absent THEN ThrowTypeError(s) ELSE Ok(told.s, told.v)
SensorIsWithin(num, low, high) == ~NumLess(num, NumFromInt(low)) /\ NumLess(num, NumFromInt(high))
SensorUpdate(s, type, given) ==
  LET keys == SensorKeys[type]
      virtual == SensorOfType(s, type)
      isFull == \A i \in DOMAIN keys : keys[i] \in DOMAIN given /\ (IF keys[i] \in DOMAIN given THEN SensorIsReal(given[keys[i]]) ELSE FALSE)
      reading == [key \in Range(keys) |-> given[key].value]
      isAngle == type \in {N("absolute-orientation"), N("relative-orientation")}
      isIn == ~isAngle \/ (IF isAngle THEN SensorIsWithin(reading["alpha"], 0, 360) /\ SensorIsWithin(reading["beta"], -180, 180) /\ SensorIsWithin(reading["gamma"], -90, 90) ELSE FALSE)
      isNews == IF type # N("ambient-light") \/ virtual.reading = Absent THEN TRUE
                ELSE LET old == virtual.reading["illuminance"]
                         new == reading["illuminance"]
                     IN ~NumLess(NumAbs(NumSub(old, new)), NumFromInt(25)) /\ SensorShown(type, "illuminance", old) # SensorShown(type, "illuminance", new)
      ticked == WebClockTick(s)
      s1 == SensorPut(ticked, type, [virtual EXCEPT !.reading = reading, !.at = WebClockNumber(ticked)])
  IN IF type \notin DOMAIN SensorKeys \/ virtual = Absent THEN ThrowTypeError(s) ELSE IF ~isFull THEN ThrowTypeError(s) ELSE IF ~isIn THEN ThrowTypeError(s)
     ELSE Ok(IF ~isNews \/ ~virtual.isOn THEN s ELSE OrientSense(SensorExpose(s1), type), Undefined)
\* Gives each page that has sensors the readings that it doesn't know, while it's visible and in the focused page's origin (§5.5).
SensorExpose(s) ==
  LET MaySee(t, id) == DeviceHasFocus(t, id) /\ ~DeviceIsHidden(t, id)
      Look(t, this) ==
        LET id == O(t, this).slots.realm
            type == SensorTypeOf(t, this)
            virtual == SensorOfType(t, type)
            seen == SensorSeen(t, this)
            isOld == IF seen = Absent THEN FALSE ELSE seen.at = virtual.at
            given == SetWebPageAt(t, id, [sensed |-> (type :> [reading |-> virtual.reading, at |-> virtual.at]) @@ WebPageAt(t, id).sensed])
            own == SelectSeq(WebState(t).sensing, LAMBDA one : SensorTypeOf(t, one) = type /\ O(t, one).slots.realm = id)
        IN IF ~DeviceIsLive(t, id) \/ virtual = Absent THEN t ELSE IF virtual.reading = Absent \/ isOld THEN t ELSE IF ~MaySee(t, id) THEN t ELSE WebFold(SensorReport, given, own)
  IN WebFold(Look, s, WebState(s).sensing)
\* Reports a sensor's reading, no sooner than its frequency lets it (§8.9).
SensorReport(s, this) ==
  LET slots == O(s, this).slots
      virtual == SensorOfType(s, SensorTypeOf(s, this))
      reach == NumDiv(NumFromInt(1000), MathMin2(MathMax2(slots.frequency, virtual.least), virtual.most))
      past == NumSub(virtual.at, slots.firedAt)
      wait == IF slots.firedAt = Absent THEN PosZero ELSE IF NumLess(past, reach) THEN MathCeil(NumSub(reach, past)) ELSE PosZero
      Later(t) == WebAddTimer(t, wait, [kind |-> "sensor", step |-> "read", sensor |-> this])
  IN IF slots.isPending \/ slots.mode # "activated" THEN s ELSE WebInPage(SetSlots(s, this, [isPending |-> TRUE]), slots.realm, Later).s

\* Device Orientation and Motion. The events follow a driver's readings of the virtual sensors.
DeviceOrientationEvent_requestPermission(s, this, a) == OrientAsk(s, <<N("accelerometer"), N("gyroscope")>> \o (IF Len(a) = 0 THEN <<>> ELSE IF a[1] = True THEN <<N("magnetometer")>> ELSE <<>>))
DeviceMotionEvent_requestPermission(s, this, a) == OrientAsk(s, <<N("accelerometer"), N("gyroscope")>>)
OrientAsk(s, names) ==
  LET isBlocked == ~UserIsActive(s, s.realmId) /\ (\E i \in DOMAIN names : PermissionAt(s, s.realmId, names[i]) = N("prompt")) IN
  IF ~DeviceIsLive(s, s.realmId) THEN LockRefused(s, "InvalidStateError") ELSE IF isBlocked THEN DeviceRefused(s, "NotAllowedError")
  ELSE DeviceAnswer(s, IF \A i \in DOMAIN names : PermissionIsGiven(s, s.realmId, names[i]) THEN SV("granted") ELSE SV("denied"))
DeviceMotionEventAcceleration_get(s, this, name) == Ok(s, O(s, this).slots[name])
DeviceMotionEventRotationRate_get(s, this, name) == Ok(s, O(s, this).slots[name])
WebSlots_DeviceMotionEventAcceleration == {"x", "y", "z"}
WebSlots_DeviceMotionEventRotationRate == {"alpha", "beta", "gamma"}
\* A part of a motion event, Null where its dictionary has none, and one object each time.
OrientPart(s, this, name, slot, iface) ==
  LET init == O(s, this).slots.init
      given == IF name \in DOMAIN init THEN init[name] ELSE Absent
      keys == IF iface = "DeviceMotionEventRotationRate" THEN {"alpha", "beta", "gamma"} ELSE {"x", "y", "z"}
  IN IF given = Absent THEN Ok(s, Null) ELSE WebSame(s, this, slot, iface, [key \in keys |-> IF key \in DOMAIN given THEN given[key] ELSE Null])
DeviceMotionEvent_get_acceleration(s, this) == OrientPart(s, this, "acceleration", "ownAcceleration", "DeviceMotionEventAcceleration")
DeviceMotionEvent_get_accelerationIncludingGravity(s, this) == OrientPart(s, this, "accelerationIncludingGravity", "ownGravity", "DeviceMotionEventAcceleration")
DeviceMotionEvent_get_rotationRate(s, this) == OrientPart(s, this, "rotationRate", "ownRotation", "DeviceMotionEventRotationRate")
\* The latest reading of a virtual sensor to a tenth, or Absent.
OrientOf(s, type) ==
  LET virtual == SensorOfType(s, type) IN
  IF virtual = Absent THEN Absent ELSE IF ~virtual.isOn \/ virtual.reading = Absent THEN Absent
  ELSE [key \in DOMAIN virtual.reading |-> Num(SensorTenth(IF type = N("gyroscope") THEN NumDiv(NumMul(virtual.reading[key], NumFromInt(180)), MatrixPi) ELSE virtual.reading[key]))]
\* Whether the host can ever tell a type's readings.
OrientIsOn(s, type) == LET virtual == SensorOfType(s, type) IN IF virtual = Absent THEN FALSE ELSE virtual.isOn
OrientNames == {N("deviceorientation"), N("deviceorientationabsolute"), N("devicemotion")}
\* Tells a page of an event's readings at the next interval, which a new listener asks for too, since its page has no fresh ones.
OrientSoon(s, id, name) ==
  LET page == WebPageAt(s, id) IN
  IF page.isClosed \/ page.worker # Absent \/ name \in page.orienting THEN s
  ELSE WebInPage(SetWebPageAt(s, id, [orienting |-> page.orienting \cup {name}]), id, LAMBDA t : WebAddTimer(t, NumFromInt(16), [kind |-> "device", step |-> "orient", page |-> id, name |-> name])).s
\* Fires an event with the readings, of which there are none on a host that has no sensor for it. A gyroscope tells of radians, and the
\* event of degrees.
OrientRun(s, task) ==
  LET id == task.page
      s1 == SetWebPageAt(s, id, [orienting |-> WebPageAt(s, id).orienting \ {task.name}])
      isMotion == task.name = N("devicemotion")
      isAbsolute == task.name = N("deviceorientationabsolute") \/ (task.name = N("deviceorientation") /\ ~OrientIsOn(s, N("relative-orientation")) /\ OrientIsOn(s, N("absolute-orientation")))
      types == IF isMotion THEN <<N("accelerometer"), N("linear-acceleration"), N("gyroscope")>> ELSE IF isAbsolute THEN <<N("absolute-orientation")>> ELSE <<N("relative-orientation")>>
      on == SelectSeq(types, LAMBDA type : OrientIsOn(s, type))
      isWaiting == \E i \in DOMAIN on : OrientOf(s, on[i]) = Absent
      names == <<N("accelerometer"), N("gyroscope")>> \o (IF isAbsolute THEN <<N("magnetometer")>> ELSE <<>>)
      mays == \A i \in DOMAIN names : PolicyAllows(s, id, names[i]) /\ (on = <<>> \/ PermissionIsGiven(s, id, names[i]))
      Part(name, reading) == IF reading = Absent THEN [other \in {} |-> Absent] ELSE name :> reading
      rate == OrientOf(s, N("gyroscope"))
      moved == Part("acceleration", OrientOf(s, N("linear-acceleration"))) @@ Part("accelerationIncludingGravity", OrientOf(s, N("accelerometer"))) @@ [interval |-> IntV(16)]
               @@ Part("rotationRate", IF rate = Absent THEN Absent ELSE [alpha |-> rate["x"], beta |-> rate["y"], gamma |-> rate["z"]])
      turned == (IF on = <<>> THEN [alpha |-> Null, beta |-> Null, gamma |-> Null] ELSE OrientOf(s, types[1])) @@ [absolute |-> Bool(isAbsolute)]
  IN IF isWaiting \/ DeviceIsHidden(s, id) \/ ~mays THEN s1
     ELSE WebFireWith(s1, WebWindowAt(s1, id), IF isMotion THEN "DeviceMotionEvent" ELSE "DeviceOrientationEvent", task.name, IF isMotion THEN moved ELSE turned).s
\* Tells every page that listens of a new reading of a type.
OrientSense(s, type) ==
  LET names == CASE type \in {N("accelerometer"), N("linear-acceleration"), N("gyroscope")} -> <<N("devicemotion")>>
                 [] type = N("relative-orientation") -> <<N("deviceorientation")>>
                 [] type = N("absolute-orientation") -> <<N("deviceorientationabsolute")>> \o (IF OrientIsOn(s, N("relative-orientation")) THEN <<>> ELSE <<N("deviceorientation")>>)
                 [] OTHER -> <<>>
      Hears(t, id, name) == LET known == WebListeners(t, WebWindowAt(t, id)) IN \E i \in DOMAIN known : known[i].type = name
      Tell(t, id) == IF ~DeviceIsLive(t, id) \/ WebPageAt(t, id).worker # Absent THEN t ELSE WebFold(LAMBDA acc, name : IF Hears(acc, id, name) THEN OrientSoon(acc, id, name) ELSE acc, t, names)
  IN IF names = <<>> THEN s ELSE WebFold(Tell, s, [i \in 1..Len(s.realms) |-> i] \o <<>>)
