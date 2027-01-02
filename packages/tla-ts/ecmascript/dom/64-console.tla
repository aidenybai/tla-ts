\* The console, https://console.spec.whatwg.org. Its printer shows nothing, and its counts, groups and
\* timers change only what it would show, so what scripts can observe is how it formats arguments.
ConsoleFormat(s, args) ==
  IF Len(args) < 2 \/ args[1].type # "string" THEN Ok(s, Undefined) ELSE
  LET target == args[1].value
      known == {115, 100, 105, 102, 111, 79, 99}
      at == {i \in 1..(Len(target) - 1) : target[i] = 37 /\ target[i + 1] \in known}
      i == CHOOSE i \in at : \A j \in at : i <= j
      specifier == target[i + 1]
      isNumber == specifier \in {100, 105, 102}
      text == IF isNumber /\ args[2].type = "symbol" THEN Ok(s, SV("NaN"))
              ELSE CASE specifier = 115 -> IF args[2].type = "symbol" THEN Ok(s, SymbolDescriptiveString(s, args[2])) ELSE ToStr(s, args[2])
                     [] isNumber -> ToStr(s, args[2])
                     [] OTHER -> Ok(s, SV(""))
      rest == SubSeq(target, 1, i - 1) \o (IF isNumber THEN <<>> ELSE Val(text).value) \o SubSeq(target, i + 2, Len(target))
  IN IF at = {} THEN Ok(s, Undefined) ELSE IF IsAbrupt(text) THEN text
     ELSE ConsoleFormat(text.s, <<Str(rest)>> \o SubSeq(args, 3, Len(args)))
Console_assert(s, this, a) ==
  LET data == a[2]
      message == N("Assertion failed")
      first == IF data = <<>> THEN <<Str(message)>>
               ELSE IF data[1].type = "string" THEN <<Str(message \o N(": ") \o data[1].value)>> \o Tail(data) ELSE <<Str(message)>> \o data
  IN IF a[1] = True THEN Ok(s, Undefined) ELSE ConsoleFormat(s, first)
Console_debug(s, this, a) == ConsoleFormat(s, a[1])
Console_error(s, this, a) == ConsoleFormat(s, a[1])
Console_info(s, this, a) == ConsoleFormat(s, a[1])
Console_log(s, this, a) == ConsoleFormat(s, a[1])
Console_trace(s, this, a) == ConsoleFormat(s, a[1])
Console_warn(s, this, a) == ConsoleFormat(s, a[1])
Console_dirxml(s, this, a) == ConsoleFormat(s, a[1])
Console_group(s, this, a) == ConsoleFormat(s, a[1])
Console_groupCollapsed(s, this, a) == ConsoleFormat(s, a[1])
Console_clear(s, this, a) == Ok(s, Undefined)
Console_groupEnd(s, this, a) == Ok(s, Undefined)
Console_table(s, this, a) == Ok(s, Undefined)
Console_dir(s, this, a) == Ok(s, Undefined)
Console_count(s, this, a) == Ok(s, Undefined)
Console_countReset(s, this, a) == Ok(s, Undefined)
Console_time(s, this, a) == Ok(s, Undefined)
Console_timeLog(s, this, a) == Ok(s, Undefined)
Console_timeEnd(s, this, a) == Ok(s, Undefined)
