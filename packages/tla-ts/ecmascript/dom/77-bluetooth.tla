\* Web Bluetooth, on a host without an adapter.
\* The names of the GATT assigned numbers (§7.2), each before the four digits of its number.
BluetoothNames_Services ==
  N(" generic_access 1800 generic_attribute 1801 immediate_alert 1802 link_loss 1803 tx_power 1804 current_time 1805 reference_time_update 1806 next_dst_change 1807 ") \o
  N("glucose 1808 health_thermometer 1809 device_information 180a heart_rate 180d phone_alert_status 180e battery_service 180f blood_pressure 1810 alert_notification 1811 ") \o
  N("human_interface_device 1812 scan_parameters 1813 running_speed_and_cadence 1814 automation_io 1815 cycling_speed_and_cadence 1816 cycling_power 1818 ") \o
  N("location_and_navigation 1819 environmental_sensing 181a body_composition 181b user_data 181c weight_scale 181d bond_management 181e continuous_glucose_monitoring 181f ") \o
  N("internet_protocol_support 1820 indoor_positioning 1821 pulse_oximeter 1822 http_proxy 1823 transport_discovery 1824 object_transfer 1825 fitness_machine 1826 ") \o
  N("mesh_provisioning 1827 mesh_proxy 1828 reconnection_configuration 1829 ")
BluetoothNames_Characteristics ==
  N(" gap.device_name 2a00 gap.appearance 2a01 gap.peripheral_privacy_flag 2a02 gap.reconnection_address 2a03 gap.peripheral_preferred_connection_parameters 2a04 ") \o
  N("gatt.service_changed 2a05 alert_level 2a06 tx_power_level 2a07 date_time 2a08 day_of_week 2a09 day_date_time 2a0a exact_time_100 2a0b exact_time_256 2a0c dst_offset 2a0d ") \o
  N("time_zone 2a0e local_time_information 2a0f secondary_time_zone 2a10 time_with_dst 2a11 time_accuracy 2a12 time_source 2a13 reference_time_information 2a14 ") \o
  N("time_broadcast 2a15 time_update_control_point 2a16 time_update_state 2a17 glucose_measurement 2a18 battery_level 2a19 battery_power_state 2a1a battery_level_state 2a1b ") \o
  N("temperature_measurement 2a1c temperature_type 2a1d intermediate_temperature 2a1e temperature_celsius 2a1f temperature_fahrenheit 2a20 measurement_interval 2a21 ") \o
  N("boot_keyboard_input_report 2a22 system_id 2a23 model_number_string 2a24 serial_number_string 2a25 firmware_revision_string 2a26 hardware_revision_string 2a27 ") \o
  N("software_revision_string 2a28 manufacturer_name_string 2a29 ieee_11073-20601_regulatory_certification_data_list 2a2a current_time 2a2b magnetic_declination 2a2c ") \o
  N("position_2d 2a2f position_3d 2a30 scan_refresh 2a31 boot_keyboard_output_report 2a32 boot_mouse_input_report 2a33 glucose_measurement_context 2a34 ") \o
  N("blood_pressure_measurement 2a35 intermediate_cuff_pressure 2a36 heart_rate_measurement 2a37 body_sensor_location 2a38 heart_rate_control_point 2a39 removable 2a3a ") \o
  N("service_required 2a3b scientific_temperature_celsius 2a3c string 2a3d network_availability 2a3e alert_status 2a3f ringer_control_point 2a40 ringer_setting 2a41 ") \o
  N("alert_category_id_bit_mask 2a42 alert_category_id 2a43 alert_notification_control_point 2a44 unread_alert_status 2a45 new_alert 2a46 supported_new_alert_category 2a47 ") \o
  N("supported_unread_alert_category 2a48 blood_pressure_feature 2a49 hid_information 2a4a report_map 2a4b hid_control_point 2a4c report 2a4d protocol_mode 2a4e ") \o
  N("scan_interval_window 2a4f pnp_id 2a50 glucose_feature 2a51 record_access_control_point 2a52 rsc_measurement 2a53 rsc_feature 2a54 sc_control_point 2a55 digital 2a56 ") \o
  N("digital_output 2a57 analog 2a58 analog_output 2a59 aggregate 2a5a csc_measurement 2a5b csc_feature 2a5c sensor_location 2a5d plx_spot_check_measurement 2a5e ") \o
  N("plx_continuous_measurement 2a5f plx_features 2a60 pulse_oximetry_control_point 2a62 cycling_power_measurement 2a63 cycling_power_vector 2a64 cycling_power_feature 2a65 ") \o
  N("cycling_power_control_point 2a66 location_and_speed 2a67 navigation 2a68 position_quality 2a69 ln_feature 2a6a ln_control_point 2a6b elevation 2a6c pressure 2a6d ") \o
  N("temperature 2a6e humidity 2a6f true_wind_speed 2a70 true_wind_direction 2a71 apparent_wind_speed 2a72 apparent_wind_direction 2a73 gust_factor 2a74 ") \o
  N("pollen_concentration 2a75 uv_index 2a76 irradiance 2a77 rainfall 2a78 wind_chill 2a79 heat_index 2a7a dew_point 2a7b descriptor_value_changed 2a7d ") \o
  N("aerobic_heart_rate_lower_limit 2a7e aerobic_threshold 2a7f age 2a80 anaerobic_heart_rate_lower_limit 2a81 anaerobic_heart_rate_upper_limit 2a82 anaerobic_threshold 2a83 ") \o
  N("aerobic_heart_rate_upper_limit 2a84 date_of_birth 2a85 date_of_threshold_assessment 2a86 email_address 2a87 fat_burn_heart_rate_lower_limit 2a88 ") \o
  N("fat_burn_heart_rate_upper_limit 2a89 first_name 2a8a five_zone_heart_rate_limits 2a8b gender 2a8c heart_rate_max 2a8d height 2a8e hip_circumference 2a8f last_name 2a90 ") \o
  N("maximum_recommended_heart_rate 2a91 resting_heart_rate 2a92 sport_type_for_aerobic_and_anaerobic_thresholds 2a93 three_zone_heart_rate_limits 2a94 ") \o
  N("two_zone_heart_rate_limit 2a95 vo2_max 2a96 waist_circumference 2a97 weight 2a98 database_change_increment 2a99 user_index 2a9a body_composition_feature 2a9b ") \o
  N("body_composition_measurement 2a9c weight_measurement 2a9d weight_scale_feature 2a9e user_control_point 2a9f magnetic_flux_density_2D 2aa0 magnetic_flux_density_3D 2aa1 ") \o
  N("language 2aa2 barometric_pressure_trend 2aa3 bond_management_control_point 2aa4 bond_management_feature 2aa5 gap.central_address_resolution_support 2aa6 ") \o
  N("cgm_measurement 2aa7 cgm_feature 2aa8 cgm_status 2aa9 cgm_session_start_time 2aaa cgm_session_run_time 2aab cgm_specific_ops_control_point 2aac ") \o
  N("indoor_positioning_configuration 2aad latitude 2aae longitude 2aaf local_north_coordinate 2ab0 local_east_coordinate.xml 2ab1 floor_number 2ab2 altitude 2ab3 ") \o
  N("uncertainty 2ab4 location_name 2ab5 uri 2ab6 http_headers 2ab7 http_status_code 2ab8 http_entity_body 2ab9 http_control_point 2aba https_security 2abb ") \o
  N("tds_control_point 2abc ots_feature 2abd object_name 2abe object_type 2abf object_size 2ac0 object_first_created 2ac1 object_last_modified 2ac2 object_id 2ac3 ") \o
  N("object_properties 2ac4 object_action_control_point 2ac5 object_list_control_point 2ac6 object_list_filter 2ac7 object_changed 2ac8 resolvable_private_address_only 2ac9 ") \o
  N("fitness_machine_feature 2acc treadmill_data 2acd cross_trainer_data 2ace step_climber_data 2acf stair_climber_data 2ad0 rower_data 2ad1 indoor_bike_data 2ad2 ") \o
  N("training_status 2ad3 supported_speed_range 2ad4 supported_inclination_range 2ad5 supported_resistance_level_range 2ad6 supported_heart_rate_range 2ad7 ") \o
  N("supported_power_range 2ad8 fitness_machine_control_point 2ad9 fitness_machine_status 2ada date_utc 2aed ")
BluetoothNames_Descriptors ==
  N(" gatt.characteristic_extended_properties 2900 gatt.characteristic_user_description 2901 gatt.client_characteristic_configuration 2902 ") \o
  N("gatt.server_characteristic_configuration 2903 gatt.characteristic_presentation_format 2904 gatt.characteristic_aggregate_format 2905 valid_range 2906 ") \o
  N("external_report_reference 2907 report_reference 2908 number_of_digitals 2909 value_trigger_setting 290a es_configuration 290b es_measurement 290c es_trigger_setting 290d ") \o
  N("time_trigger_setting 290e ")
BluetoothBlocked == {N("00001812-0000-1000-8000-00805f9b34fb"), N("00001530-1212-efde-1523-785feabcd123"), N("f000ffc0-0451-4000-b000-000000000000"), N("00060000-0000-1000-8000-00805f9b34fb"), N("0000fffd-0000-1000-8000-00805f9b34fb"), N("0000fff9-0000-1000-8000-00805f9b34fb"), N("0000fde2-0000-1000-8000-00805f9b34fb"), N("00002a03-0000-1000-8000-00805f9b34fb"), N("00002a25-0000-1000-8000-00805f9b34fb")}
BluetoothIsUuid(units) ==
  Len(units) = 36 /\ (IF Len(units) = 36 THEN \A i \in 1..36 : IF i \in {9, 14, 19, 24} THEN units[i] = 45 ELSE units[i] \in 48..57 \cup 97..102 ELSE FALSE)
BluetoothAlias(digits) == Repeat(48, 8 - Len(digits)) \o digits \o N("-0000-1000-8000-00805f9b34fb")
BluetoothNumbered(number) ==
  LET high == NumToInt(MathFloor(NumDivide(number, NumFromInt(65536))))
      low == NumToInt(NumRem(number, NumFromInt(65536)))
      digits == WebHexText(low)
  IN BluetoothAlias(IF high = 0 THEN digits ELSE WebHexText(high) \o Repeat(48, 4 - Len(digits)) \o digits)
\* The UUID of an alias, a UUID or a name in a table (§7.1), or Absent.
BluetoothResolve(given, table) ==
  LET name == given.value
      isName == name # <<>> /\ \A i \in DOMAIN name : name[i] \in WebAsciiDigits \cup 97..122 \cup {95, 45, 46}
      at == FetchFind(table, <<32>> \o name \o <<32>>, 1)
  IN IF IsNumber(given) THEN BluetoothNumbered(name) ELSE IF BluetoothIsUuid(name) THEN name ELSE IF ~isName THEN Absent
     ELSE IF at = 0 THEN Absent ELSE BluetoothAlias(FetchAt(table, at + Len(name) + 2, 4))
BluetoothService(given) == BluetoothResolve(given, BluetoothNames_Services)
BluetoothAnswer(s, uuid) == IF uuid = Absent THEN ThrowTypeError(s) ELSE Ok(s, Str(uuid))
BluetoothUUID_getService(s, this, a) == BluetoothAnswer(s, BluetoothService(a[1]))
BluetoothUUID_getCharacteristic(s, this, a) == BluetoothAnswer(s, BluetoothResolve(a[1], BluetoothNames_Characteristics))
BluetoothUUID_getDescriptor(s, this, a) == BluetoothAnswer(s, BluetoothResolve(a[1], BluetoothNames_Descriptors))
BluetoothUUID_canonicalUUID(s, this, a) == Ok(s, Str(BluetoothNumbered(a[1].value)))

\* Canonical filters (§4), whose fault names what is wrong with them.
BluetoothData(s, init) ==
  LET prefix == IF "dataPrefix" \in DOMAIN init THEN WebSourceBytes(s, init["dataPrefix"]) ELSE <<>>
      mask == IF "mask" \in DOMAIN init THEN WebSourceBytes(s, init["mask"]) ELSE Repeat(255, Len(prefix))
  IN [fault |-> IF ("dataPrefix" \in DOMAIN init /\ prefix = <<>>) \/ Len(mask) # Len(prefix) THEN "TypeError" ELSE "none", prefix |-> prefix, mask |-> mask]
BluetoothFault(faults) == LET bad == SelectSeq(faults, LAMBDA one : one # "none") IN IF bad = <<>> THEN "none" ELSE bad[1]
\* The data of makers, by company identifier. Apple's iBeacons are on the blocklist.
BluetoothMakers(s, list) ==
  LET Of(i) == LET data == BluetoothData(s, list[i]) IN [key |-> list[i]["companyIdentifier"], data |-> data]
      items == [i \in DOMAIN list |-> Of(i)] \o <<>>
      IsBeacon(one) == one.key.value = NumFromInt(76) /\ one.data.prefix # <<>> /\ (IF one.data.prefix = <<>> \/ one.data.fault # "none" THEN FALSE ELSE one.data.prefix[1] = 2 /\ one.data.mask[1] = 255)
      Fault(i) == IF IsBeacon(items[i]) THEN "SecurityError" ELSE IF \E k \in 1..(i - 1) : items[k].key.value = items[i].key.value THEN "TypeError" ELSE items[i].data.fault
  IN [fault |-> IF list = <<>> THEN "TypeError" ELSE BluetoothFault([i \in DOMAIN list |-> Fault(i)]), items |-> items]
BluetoothServices(s, list) ==
  LET Of(i) == [key |-> BluetoothService(list[i]["service"]), data |-> BluetoothData(s, list[i])]
      items == [i \in DOMAIN list |-> Of(i)] \o <<>>
      Fault(one) == IF one.key = Absent THEN "TypeError" ELSE IF one.key \in BluetoothBlocked THEN "SecurityError" ELSE one.data.fault
  IN [fault |-> IF list = <<>> THEN "TypeError" ELSE BluetoothFault([i \in DOMAIN items |-> Fault(items[i])]), items |-> [i \in DOMAIN items |-> [items[i] EXCEPT !.key = Str(@)]]]
BluetoothFilter(s, init) ==
  LET none == [fault |-> "none", items |-> <<>>]
      given == WebFieldOr(init, "services", <<>>)
      services == [i \in DOMAIN given |-> BluetoothService(given[i])] \o <<>>
      isNamed == "name" \in DOMAIN init
      isPrefixed == "namePrefix" \in DOMAIN init
      IsLong(key) == Len(WebUtf8Encode(init[key].value)) > 248
      makers == IF "manufacturerData" \in DOMAIN init THEN BluetoothMakers(s, init["manufacturerData"]) ELSE none
      served == IF "serviceData" \in DOMAIN init THEN BluetoothServices(s, init["serviceData"]) ELSE none
      fault == CASE DOMAIN init = {} \/ ("services" \in DOMAIN init /\ given = <<>>) \/ Absent \in Range(services) -> "TypeError"
                 [] Range(services) \cap BluetoothBlocked # {} -> "SecurityError"
                 [] (IF isNamed THEN IsLong("name") ELSE FALSE) \/ (IF isPrefixed THEN init["namePrefix"].value = <<>> \/ IsLong("namePrefix") ELSE FALSE) -> "TypeError"
                 [] OTHER -> BluetoothFault(<<makers.fault, served.fault>>)
  IN [fault |-> fault, services |-> services, makers |-> makers.items, served |-> served.items,
      name |-> IF isNamed THEN init["name"] ELSE Null, namePrefix |-> IF isPrefixed THEN init["namePrefix"] ELSE Null]
BluetoothThrow(s, fault) == IF fault = "TypeError" THEN ThrowTypeError(s) ELSE WebThrow(s, fault)

\* Bluetooth §4.
Navigator_get_bluetooth(s, this) == WebSame(s, this, "bluetooth", "Bluetooth", DeviceTarget @@ [realm |-> WebHomeOf(s, this)])
Bluetooth_get_referringDevice(s, this) == Ok(s, Null)
Bluetooth_getAvailability(s, this, a) == DeviceAnswer(s, False)
Bluetooth_getDevices(s, this, a) ==
  LET use == PolicyUse(s, WebHomeOf(s, this), N("bluetooth")) IN IF use.v THEN DeviceList(use.s, <<>>) ELSE LockRefused(use.s, "SecurityError")
Bluetooth_requestDevice(s, this, a) ==
  LET id == WebHomeOf(s, this)
      use == PolicyUse(s, id, N("bluetooth"))
      filters == WebFieldOr(a[1], "filters", Absent)
      excluded == WebFieldOr(a[1], "exclusionFilters", Absent)
      optional == a[1]["optionalServices"]
      isAll == a[1]["acceptAllDevices"] = True
      Fault(list) == IF list = Absent THEN "none" ELSE IF list = <<>> THEN "TypeError" ELSE BluetoothFault([i \in DOMAIN list |-> BluetoothFilter(s, list[i]).fault])
      fault == BluetoothFault(<<Fault(filters), Fault(excluded), IF \E i \in DOMAIN optional : BluetoothService(optional[i]) = Absent THEN "TypeError" ELSE "none">>)
  IN CASE (excluded # Absent /\ filters = Absent) \/ (filters # Absent) = isAll -> DeviceBad(s)
       [] ~use.v \/ ~UserIsActive(s, id) -> DeviceRefused(use.s, "SecurityError")
       [] fault = "TypeError" -> DeviceBad(use.s)
       [] fault # "none" -> DeviceRefused(use.s, fault)
       [] OTHER -> DeviceRefused(use.s, "NotFoundError")
\* A scan needs an adapter, which this host lacks once its options are right.
Bluetooth_requestLEScan(s, this, a) ==
  LET id == WebHomeOf(s, this)
      use == PolicyUse(s, id, N("bluetooth"))
      filters == WebFieldOr(a[1], "filters", Absent)
      isAll == a[1]["acceptAllAdvertisements"] = True
      fault == BluetoothFault([i \in DOMAIN filters |-> BluetoothFilter(s, filters[i]).fault])
  IN CASE ~use.v -> LockRefused(use.s, "SecurityError")
       [] (isAll /\ filters # Absent) \/ (~isAll /\ (filters = Absent \/ filters = <<>>)) -> DeviceBad(use.s)
       [] ~isAll /\ (IF isAll THEN FALSE ELSE fault = "TypeError") -> DeviceBad(use.s)
       [] ~isAll /\ (IF isAll THEN FALSE ELSE fault # "none") -> DeviceRefused(use.s, fault)
       [] ~PermissionIsGiven(s, id, N("bluetooth-le-scan")) -> DeviceRefused(use.s, "NotAllowedError")
       [] OTHER -> DeviceRefused(use.s, "NotSupportedError")

\* Scan filters (Web Bluetooth Scanning §3.2).
BluetoothDataPut(s, this, data) ==
  LET prefix == StreamBufferOf(s, data.prefix)
      mask == StreamBufferOf(prefix.s, data.mask)
  IN SetSlots(mask.s, this, [dataPrefix |-> prefix.v, mask |-> mask.v])
WebSlots_BluetoothDataFilter == {"dataPrefix", "mask"}
BluetoothDataFilter_new(s, this, a) == LET data == BluetoothData(s, a[1]) IN IF data.fault = "none" THEN Ok(BluetoothDataPut(s, this, data), this) ELSE BluetoothThrow(s, data.fault)
BluetoothMapPut(s, this, items) ==
  LET Put(acc, one) == LET made == WebAlloc(acc, "BluetoothDataFilter", [dataPrefix |-> Null, mask |-> Null])
                       IN WebLikeCall(BluetoothDataPut(made.s, made.v, one.data), this, TRUE, "set", <<one.key, made.v>>).s
  IN WebFold(Put, s, items)
BluetoothMapNew(s, this, a, name, Canonical(_, _)) ==
  LET keys == EnumerableOwnProperties(s, a[1], "key")
      list == WebConvert(s, a[1], [k |-> "sequence", t |-> [k |-> "dictionary", name |-> name]])
      got == Canonical(list.s, Val(list))
  IN IF a[1] = Absent THEN Ok(s, this) ELSE IF IsAbrupt(keys) THEN keys ELSE IF Val(keys) = <<>> THEN Ok(s, this)
     ELSE IF IsAbrupt(list) THEN list ELSE IF got.fault # "none" THEN BluetoothThrow(list.s, got.fault) ELSE Ok(BluetoothMapPut(list.s, this, got.items), this)
BluetoothManufacturerDataFilter_new(s, this, a) == BluetoothMapNew(s, this, a, "BluetoothManufacturerDataFilterInit", BluetoothMakers)
BluetoothServiceDataFilter_new(s, this, a) == BluetoothMapNew(s, this, a, "BluetoothServiceDataFilterInit", BluetoothServices)
WebSlots_BluetoothLEScanFilter == {"name", "namePrefix", "services", "manufacturerData", "serviceData"}
BluetoothLEScanFilter_new(s, this, a) ==
  LET filter == BluetoothFilter(s, a[1])
      makers == WebAlloc(s, "BluetoothManufacturerDataFilter", [none |-> TRUE])
      served == WebAlloc(BluetoothMapPut(makers.s, makers.v, filter.makers), "BluetoothServiceDataFilter", [none |-> TRUE])
      list == WebFrozenArray(BluetoothMapPut(served.s, served.v, filter.served), [i \in DOMAIN filter.services |-> Str(filter.services[i])])
  IN IF filter.fault # "none" THEN BluetoothThrow(s, filter.fault) ELSE IF IsAbrupt(list) THEN list
     ELSE Ok(SetSlots(list.s, this, [name |-> filter.name, namePrefix |-> filter.namePrefix, services |-> Val(list), manufacturerData |-> makers.v, serviceData |-> served.v]), this)
