\* Buffers, commands and the queue of WebGPU (§5, §12, §13 and §19 of https://gpuweb.github.io/gpuweb/). Besides what GpuMake gives it, a buffer's slots are
\*   size and usage, the Numbers that the page gave, block, its content, and phase, the internal state "available", "unavailable" or "destroyed"
\*   pending, the promise of the map that is asked for, or Null, and mapping, Absent or [isWrite, from, upto, views], where a view is [at, size, buffer].
\* A view has its own bytes, which go to the buffer when it is unmapped. Nothing tells them apart from shared ones, since views don't overlap and no command can use the buffer until then.
\* An encoder's slots are phase, "open", "locked" or "ended", commands, and groups, how many debug groups are open.
GpuMost == 1073741816
\* A size or an offset as an integer, cut at a multiple of 8 that is more than any buffer has and less than half of what an integer can be.
GpuWhole(number) == IF NumLess(NumFromInt(GpuMost), number) THEN GpuMost ELSE NumToInt(number)
GpuUses == [MAP_READ |-> 1, MAP_WRITE |-> 2, COPY_SRC |-> 4, COPY_DST |-> 8, INDEX |-> 16, VERTEX |-> 32, UNIFORM |-> 64, STORAGE |-> 128, INDIRECT |-> 256, QUERY_RESOLVE |-> 512]
GpuHas(flags, flag) == (flags \div flag) % 2 = 1
\* A new object of a device, which is invalid where the device is lost or the page asked for something that isn't allowed.
GpuMake(s, device, name, descriptor, isFit, message, slots) ==
  WebAlloc(IF isFit THEN s ELSE GpuInvalid(s, device, message), name, [device |-> device, label |-> descriptor["label"].value, isValid |-> isFit /\ ~Slots(s, device).isLost] @@ slots)
GpuIsUsable(s, v, device) == LET slots == Slots(s, v) IN slots.isValid /\ slots.device = device /\ ~Slots(s, device).isLost
GpuBufferHas(s, buffer, flag) == GpuHas(GpuWhole(Slots(s, buffer).usage), flag)
GpuSizeOf(s, buffer) == GpuWhole(Slots(s, buffer).size)

GPUDevice_createBuffer(s, this, a) ==
  LET size == a[1]["size"].value
      usage == GpuWhole(a[1]["usage"].value)
      isMapped == a[1]["mappedAtCreation"] = True
      isFit == /\ usage \in 1..1023
               /\ GpuHas(usage, GpuUses.MAP_READ) => usage - GpuUses.MAP_READ \in {0, GpuUses.COPY_DST}
               /\ GpuHas(usage, GpuUses.MAP_WRITE) => usage - GpuUses.MAP_WRITE \in {0, GpuUses.COPY_SRC}
               /\ ~NumLess(NumFromInt(GpuLimits.maxBufferSize), size)
      made == GpuMake(s, this, "GPUBuffer", a[1], isFit, N("The size or the usage of a buffer isn't allowed"),
                      [size |-> size, usage |-> a[1]["usage"].value, block |-> ZeroBlock(IF isFit THEN GpuWhole(size) ELSE 0), phase |-> IF isMapped THEN "unavailable" ELSE "available", pending |-> Null,
                       mapping |-> IF isMapped THEN [isWrite |-> TRUE, from |-> 0, upto |-> GpuWhole(size), views |-> <<>>] ELSE Absent])
  IN IF isMapped /\ (~NumIsZero(NumRem(size, NumFromInt(4))) \/ ~IsReservable(size)) THEN ThrowError(s, "RangeError")
     ELSE IF isMapped /\ ~FitsDataBlock(size) THEN Assert(FALSE, BlockLimitText)
     ELSE Ok(IF isMapped THEN GpuNoteMapped(made.s, made.v) ELSE made.s, made.v)
GPUBuffer_get_size(s, this) == Ok(s, Num(Slots(s, this).size))
GPUBuffer_get_usage(s, this) == Ok(s, Num(Slots(s, this).usage))
GPUBuffer_get_mapState(s, this) ==
  LET slots == Slots(s, this) IN Ok(s, Str(IF slots.mapping # Absent THEN N("mapped") ELSE IF slots.pending # Null THEN N("pending") ELSE N("unmapped")))
GPUBuffer_destroy(s, this, a) == Ok(SetSlots(GpuUnmapped(s, this), this, [phase |-> "destroyed", block |-> ZeroBlock(0)]), Undefined)

\* Mapping (§5.2).
GpuNoteMapped(s, buffer) == LET device == Slots(s, buffer).device IN SetSlots(s, device, [mapped |-> Append(Slots(s, device).mapped, buffer)])
GpuForgetMapped(s, buffer) == LET device == Slots(s, buffer).device IN SetSlots(s, device, [mapped |-> SelectSeq(Slots(s, device).mapped, LAMBDA one : one # buffer)])
GPUBuffer_mapAsync(s, this, a) ==
  LET slots == Slots(s, this)
      mode == GpuWhole(a[1].value)
      from == GpuWhole(a[2].value)
      length == IF a[3] = Absent THEN IntegerMax(0, GpuWhole(slots.size) - from) ELSE GpuWhole(a[3].value)
      isFit == /\ slots.isValid /\ slots.phase = "available"
               /\ from % 8 = 0 /\ length % 4 = 0 /\ from + length <= GpuWhole(slots.size)
               /\ mode \in {1, 2} /\ GpuBufferHas(s, this, IF mode = 1 THEN GpuUses.MAP_READ ELSE GpuUses.MAP_WRITE)
      isLost == Slots(s, slots.device).isLost
      refusal == WebException(GpuInvalid(s, slots.device, N("The buffer is mapped already or is about to be")), "OperationError", WebExceptionNames["OperationError"])
      refused == StreamRejected(refusal.s, refusal.v)
      promise == StreamNewPromise(IF isFit \/ isLost THEN s ELSE GpuInvalid(s, slots.device, N("The buffer, the mode or the range isn't fit to be mapped")))
      asked == GpuNoteMapped(SetSlots(promise.s, this, [pending |-> promise.v, phase |-> IF isFit /\ ~isLost THEN "unavailable" ELSE slots.phase]), this)
      task == [kind |-> "device", step |-> "mapped", buffer |-> this, promise |-> promise.v, refusal |-> IF isLost THEN "AbortError" ELSE IF isFit THEN "" ELSE "OperationError",
               mapping |-> [isWrite |-> mode = 2, from |-> from, upto |-> from + length, views |-> <<>>]]
  IN IF slots.mapping # Absent \/ slots.pending # Null THEN Ok(refused.s, refused.v) ELSE Ok(WebAddTimer(asked, NumFromInt(0), task).s, promise.v)
\* The queue has done what came before a map, so the page gets its buffer, unless it unmapped it in between.
GpuMapped(s, task) ==
  LET failure == WebException(GpuForgetMapped(SetSlots(s, task.buffer, [pending |-> Null]), task.buffer), task.refusal, WebExceptionNames[task.refusal])
  IN IF Slots(s, task.buffer).pending # task.promise THEN s ELSE IF task.refusal # "" THEN StreamReject(failure.s, task.promise, failure.v)
     ELSE StreamResolve(SetSlots(s, task.buffer, [pending |-> Null, mapping |-> task.mapping]), task.promise, Undefined)
GPUBuffer_getMappedRange(s, this, a) ==
  LET slots == Slots(s, this)
      from == GpuWhole(a[1].value)
      length == IF a[2] = Absent THEN IntegerMax(0, GpuWhole(slots.size) - from) ELSE GpuWhole(a[2].value)
      mapping == slots.mapping
      isFit == IF mapping = Absent THEN FALSE ELSE /\ from % 8 = 0 /\ length % 4 = 0 /\ from >= mapping.from /\ from + length <= mapping.upto
                                                   /\ \A i \in DOMAIN mapping.views : from >= mapping.views[i].at + mapping.views[i].size \/ mapping.views[i].at >= from + length
      view == StreamBuffer(s, IF slots.isValid THEN BlockCopy(ZeroBlock(length), 0, slots.block, from, length) ELSE ZeroBlock(length))
  IN IF ~isFit THEN WebThrow(s, "OperationError")
     ELSE Ok(SetSlots(SetSlots(view.s, view.v, [memory |-> this]), this, [mapping |-> [mapping EXCEPT !.views = Append(@, [at |-> from, size |-> length, buffer |-> view.v])]]), view.v)
GpuUnmapped(s, buffer) ==
  LET slots == Slots(s, buffer)
      failure == WebException(s, "AbortError", WebExceptionNames["AbortError"])
      aborted == IF slots.pending = Null THEN s ELSE SetSlots(StreamReject(failure.s, slots.pending, failure.v), buffer, [pending |-> Null])
      Put(block, view) == BlockCopy(block, view.at, BufferBlock(s, view.buffer), 0, view.size)
      Detach(held, view) == DetachArrayBuffer(held, view.buffer)
      views == IF slots.mapping = Absent THEN <<>> ELSE slots.mapping.views
      isKept == IF slots.mapping = Absent THEN TRUE ELSE ~slots.mapping.isWrite \/ ~slots.isValid
  IN IF slots.pending = Null /\ slots.mapping = Absent THEN s
     ELSE SetSlots(GpuForgetMapped(WebFold(Detach, aborted, views), buffer), buffer,
                   [mapping |-> Absent, phase |-> IF slots.phase = "unavailable" THEN "available" ELSE slots.phase, block |-> IF isKept THEN slots.block ELSE WebFold(Put, slots.block, views)])
GPUBuffer_unmap(s, this, a) == Ok(GpuUnmapped(s, this), Undefined)

\* Encoding. A command that isn't allowed makes its encoder invalid, which the page learns when it finishes.
GPUDevice_createCommandEncoder(s, this, a) ==
  LET made == GpuMake(s, this, "GPUCommandEncoder", a[1], TRUE, <<>>, [phase |-> "open", commands |-> <<>>, groups |-> 0]) IN Ok(made.s, made.v)
GpuEncoded(s, this, isFit, fields) ==
  LET slots == Slots(s, this) IN
  Ok(CASE slots.phase = "ended" -> GpuInvalid(s, slots.device, N("The encoder has ended"))
       [] slots.phase = "locked" \/ ~isFit -> SetSlots(s, this, [isValid |-> FALSE, commands |-> <<>>])
       [] ~slots.isValid -> s
       [] OTHER -> SetSlots(s, this, fields), Undefined)
GpuEncode(s, this, isFit, command) == GpuEncoded(s, this, isFit, [commands |-> Append(Slots(s, this).commands, command)])
GPUDebugCommandsMixin_pushDebugGroup(s, this, a) == GpuEncoded(s, this, TRUE, [groups |-> Slots(s, this).groups + 1])
GPUDebugCommandsMixin_popDebugGroup(s, this, a) == GpuEncoded(s, this, Slots(s, this).groups > 0, [groups |-> Slots(s, this).groups - 1])
GPUDebugCommandsMixin_insertDebugMarker(s, this, a) == GpuEncoded(s, this, TRUE, <<>>)
GPUCommandEncoder_copyBufferToBuffer(s, this, a) ==
  LET isLong == Len(a) > 3
      source == a[1]
      from == IF isLong THEN GpuWhole(a[2].value) ELSE 0
      target == IF isLong THEN a[3] ELSE a[2]
      at == IF isLong THEN GpuWhole(a[4].value) ELSE 0
      given == a[Len(a)]
      size == IF given = Absent THEN GpuSizeOf(s, source) - from ELSE GpuWhole(given.value)
      device == Slots(s, this).device
      isFit == /\ GpuIsUsable(s, source, device) /\ GpuIsUsable(s, target, device) /\ source # target
               /\ GpuBufferHas(s, source, GpuUses.COPY_SRC) /\ GpuBufferHas(s, target, GpuUses.COPY_DST)
               /\ size >= 0 /\ size % 4 = 0 /\ from % 4 = 0 /\ at % 4 = 0 /\ from + size <= GpuSizeOf(s, source) /\ at + size <= GpuSizeOf(s, target)
  IN GpuEncode(s, this, isFit, [kind |-> "copy", buffers |-> <<target, source>>, textures |-> <<>>, at |-> at, from |-> from, size |-> size])
GPUCommandEncoder_clearBuffer(s, this, a) ==
  LET at == GpuWhole(a[2].value)
      size == IF a[3] = Absent THEN IntegerMax(0, GpuSizeOf(s, a[1]) - at) ELSE GpuWhole(a[3].value)
      isFit == GpuIsUsable(s, a[1], Slots(s, this).device) /\ GpuBufferHas(s, a[1], GpuUses.COPY_DST) /\ size % 4 = 0 /\ at % 4 = 0 /\ at + size <= GpuSizeOf(s, a[1])
  IN GpuEncode(s, this, isFit, [kind |-> "clear", buffers |-> <<a[1]>>, textures |-> <<>>, at |-> at, size |-> size])
GPUCommandEncoder_finish(s, this, a) ==
  LET slots == Slots(s, this)
      isFit == slots.isValid /\ slots.phase = "open" /\ slots.groups = 0
      made == GpuMake(SetSlots(s, this, [phase |-> "ended", commands |-> <<>>]), slots.device, "GPUCommandBuffer", a[1], isFit, N("The encoder is invalid, has ended already or has an open pass or debug group"),
                      [commands |-> IF isFit THEN slots.commands ELSE <<>>])
  IN Ok(made.s, made.v)

\* The queue (§19.2), which does everything at once, in the order of the calls.
GpuPutBytes(s, buffer, at, source, from, size) == SetSlots(s, buffer, [block |-> BlockCopy(Slots(s, buffer).block, at, source, from, size)])
GpuRun(s, command) ==
  CASE command.kind = "copy" -> GpuPutBytes(s, command.buffers[1], command.at, Slots(s, command.buffers[2]).block, command.from, command.size)
    [] command.kind = "clear" -> GpuPutBytes(s, command.buffers[1], command.at, ZeroBlock(command.size), 0, command.size)
    [] command.kind = "upload" -> GpuUpload(s, command.place, command.size, command.layout, Slots(s, command.buffers[1]).block)
    [] command.kind = "download" -> GpuDownload(s, command.place, command.size, command.layout, command.buffers[1])
    [] command.kind = "transfer" -> GpuTransfer(s, command.target, command.source, command.size)
\* §19.2 only asks for the state of what bind groups use, but every browser refuses a command whose buffers are mapped or whose buffers or textures are destroyed.
GpuIsReady(s, command) ==
  /\ \A i \in DOMAIN command.buffers : Slots(s, command.buffers[i]).phase = "available"
  /\ \A i \in DOMAIN command.textures : ~Slots(s, command.textures[i]).isDestroyed
GPUQueue_submit(s, this, a) ==
  LET device == Slots(s, this).device
      list == a[1]
      isFit == /\ Cardinality(Range(list)) = Len(list)
               /\ \A i \in DOMAIN list : GpuIsUsable(s, list[i], device) /\ \A j \in DOMAIN Slots(s, list[i]).commands : GpuIsReady(s, Slots(s, list[i]).commands[j])
      Spend(held, one) == SetSlots(held, one, [isValid |-> FALSE, commands |-> <<>>])
      Submit(held, one) == WebFold(GpuRun, held, Slots(s, one).commands)
      told == IF isFit THEN WebFold(Submit, s, list) ELSE GpuInvalid(s, device, N("A command buffer is invalid, was submitted before or uses something that is mapped or destroyed"))
  IN Ok(WebFold(Spend, told, list), Undefined)
GPUQueue_onSubmittedWorkDone(s, this, a) == DeviceAnswer(s, Undefined)
GPUQueue_writeBuffer(s, this, a) ==
  LET buffer == a[1]
      at == GpuWhole(a[2].value)
      source == GlSourceOf(s, a[3])
      skipped == GpuWhole(a[4].value)
      most == source.length \div source.size
      count == IF a[5] = Absent THEN most - skipped ELSE GpuWhole(a[5].value)
      size == count * source.size
      device == Slots(s, this).device
      isFit == GpuIsUsable(s, buffer, device) /\ Slots(s, buffer).phase = "available" /\ GpuBufferHas(s, buffer, GpuUses.COPY_DST) /\ at % 4 = 0 /\ at + size <= GpuSizeOf(s, buffer)
  IN CASE count < 0 \/ skipped + count > most -> WebThrow(s, "OperationError")
       [] size % 4 # 0 -> WebThrow(s, "OperationError")
       [] ~isFit -> Ok(GpuInvalid(s, device, N("The buffer or the place of the data isn't fit to be written")), Undefined)
       [] OTHER -> Ok(GpuPutBytes(s, buffer, at, BufferBlock(s, source.buffer), source.offset + skipped * source.size, size), Undefined)
