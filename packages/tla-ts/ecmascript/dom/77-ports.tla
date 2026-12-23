\* USB, HID, serial ports and MIDI, of a host that has none of their devices.
PortIsOpaque(s, id) == WebUrlOrigin(NavOriginAt(s, WebTopPage(s, id))) = <<>>
PortGiven(filter, name) == name \in DOMAIN filter
PortNeeds(filter, name, needed) == PortGiven(filter, name) => PortGiven(filter, needed)
Navigator_get_usb(s, this) == WebSame(s, this, "usb", "USB", DeviceTarget @@ [realm |-> WebHomeOf(s, this)])
WorkerNavigator_get_usb(s, this) == Navigator_get_usb(s, this)
UsbIsFilter(filter) == PortNeeds(filter, "productId", "vendorId") /\ PortNeeds(filter, "subclassCode", "classCode") /\ PortNeeds(filter, "protocolCode", "subclassCode")
USB_getDevices(s, this, a) ==
  LET id == DeviceOwner(s, WebHomeOf(s, this))
      use == PolicyUse(s, id, N("usb"))
  IN IF ~use.v \/ PortIsOpaque(s, id) THEN DeviceRefused(use.s, "SecurityError") ELSE DeviceList(use.s, <<>>)
USB_requestDevice(s, this, a) ==
  LET id == WebHomeOf(s, this)
      use == PolicyUse(s, id, N("usb"))
      filters == a[1]["filters"] \o a[1]["exclusionFilters"]
  IN CASE ~use.v \/ PortIsOpaque(s, id) -> DeviceRefused(use.s, "SecurityError")
       [] \E i \in DOMAIN filters : ~UsbIsFilter(filters[i]) -> DeviceBad(use.s)
       [] ~UserIsActive(s, id) -> LockRefused(use.s, "SecurityError")
       [] OTHER -> DeviceRefused(use.s, "NotFoundError")
PortData(a) == IF a[2] = Absent THEN Null ELSE a[2]
PortPackets(s, this, data, packets) ==
  LET list == WebFrozenArray(s, packets) IN IF IsAbrupt(list) THEN list ELSE Ok(SetSlots(list.s, this, [data |-> data, packets |-> Val(list)]), this)
WebSlots_USBInTransferResult == {"data", "status"}
USBInTransferResult_new(s, this, a) == Ok(SetSlots(s, this, [status |-> a[1], data |-> PortData(a)]), this)
WebSlots_USBOutTransferResult == {"bytesWritten", "status"}
USBOutTransferResult_new(s, this, a) == Ok(SetSlots(s, this, [status |-> a[1], bytesWritten |-> a[2]]), this)
WebSlots_USBIsochronousInTransferPacket == {"data", "status"}
USBIsochronousInTransferPacket_new(s, this, a) == USBInTransferResult_new(s, this, a)
WebSlots_USBIsochronousInTransferResult == {"data", "packets"}
USBIsochronousInTransferResult_new(s, this, a) == PortPackets(s, this, PortData(a), a[1])
WebSlots_USBIsochronousOutTransferPacket == {"bytesWritten", "status"}
USBIsochronousOutTransferPacket_new(s, this, a) == USBOutTransferResult_new(s, this, a)
WebSlots_USBIsochronousOutTransferResult == {"packets"}
USBIsochronousOutTransferResult_new(s, this, a) == PortPackets(s, this, Null, a[1])

\* WebHID §6.
Navigator_get_hid(s, this) == WebSame(s, this, "hid", "HID", DeviceTarget @@ [realm |-> WebHomeOf(s, this)])
WorkerNavigator_get_hid(s, this) == Navigator_get_hid(s, this)
HidIsFilter(filter) == DOMAIN filter # {} /\ PortNeeds(filter, "productId", "vendorId") /\ PortNeeds(filter, "usage", "usagePage")
HID_getDevices(s, this, a) ==
  LET use == PolicyUse(s, DeviceOwner(s, WebHomeOf(s, this)), N("hid")) IN IF use.v THEN DeviceList(use.s, <<>>) ELSE LockRefused(use.s, "SecurityError")
HID_requestDevice(s, this, a) ==
  LET id == WebHomeOf(s, this)
      use == PolicyUse(s, id, N("hid"))
      excluded == WebFieldOr(a[1], "exclusionFilters", Absent)
      IsBad(filters) == \E i \in DOMAIN filters : ~HidIsFilter(filters[i])
  IN CASE ~use.v \/ ~UserIsActive(s, id) -> LockRefused(use.s, "SecurityError")
       [] IsBad(a[1]["filters"]) \/ excluded = <<>> \/ (IF excluded = Absent THEN FALSE ELSE IsBad(excluded)) -> DeviceBad(use.s)
       [] OTHER -> DeviceList(use.s, <<>>)

\* Web Serial §3.
Navigator_get_serial(s, this) == WebSame(s, this, "serial", "Serial", DeviceTarget @@ [realm |-> WebHomeOf(s, this)])
WorkerNavigator_get_serial(s, this) == Navigator_get_serial(s, this)
SerialIsFilter(filter) == IF PortGiven(filter, "bluetoothServiceClassId") THEN ~PortGiven(filter, "usbVendorId") /\ ~PortGiven(filter, "usbProductId") ELSE PortGiven(filter, "usbVendorId")
Serial_getPorts(s, this, a) ==
  LET use == PolicyUse(s, DeviceOwner(s, WebHomeOf(s, this)), N("serial")) IN IF use.v THEN DeviceList(use.s, <<>>) ELSE LockRefused(use.s, "SecurityError")
Serial_requestPort(s, this, a) ==
  LET id == WebHomeOf(s, this)
      use == PolicyUse(s, id, N("serial"))
      filters == WebFieldOr(a[1], "filters", <<>>)
  IN CASE ~use.v \/ ~UserIsActive(s, id) -> LockRefused(use.s, "SecurityError")
       [] \E i \in DOMAIN filters : ~SerialIsFilter(filters[i]) -> DeviceBad(use.s)
       [] OTHER -> DeviceRefused(use.s, "NotFoundError")

\* Web MIDI §4.
Navigator_requestMIDIAccess(s, this, a) ==
  LET id == WebHomeOf(s, this)
      use == PolicyUse(s, id, N("midi"))
      sources == WebAlloc(use.s, "MIDIInputMap", [none |-> TRUE])
      targets == WebAlloc(sources.s, "MIDIOutputMap", [none |-> TRUE])
      access == WebAlloc(targets.s, "MIDIAccess", DeviceTarget @@ [inputs |-> sources.v, outputs |-> targets.v, sysexEnabled |-> WebFieldOr(a[1], "sysex", False)])
  IN IF ~use.v \/ ~PermissionIsGiven(s, id, N("midi")) THEN DeviceRefused(use.s, "NotAllowedError") ELSE DeviceAnswer(access.s, access.v)
WebSlots_MIDIAccess == {"inputs", "outputs", "sysexEnabled"}
