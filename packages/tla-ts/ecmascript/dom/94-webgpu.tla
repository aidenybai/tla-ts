\* WebGPU (https://gpuweb.github.io/gpuweb/): adapters, devices and their errors. A call's steps on the device timeline and on the queue timeline run at once,
\* and what they tell the page comes in a later task. An invalid object is one whose slot isValid is FALSE. A device's slots are
\*   label and lost, its promise, and features, the units of their names, and queue
\*   isLost, and scopes, the stack of error scopes, each [filter, error] with the first error that it caught, or Null
\*   mapped, the buffers that are mapped or about to be, which it unmaps when the page destroys it.
\* The host's adapter draws without a graphics processor, so it is a fallback adapter. It has the limits that every adapter has (§3.6.2) and, as §4.2.1 asks for, one
\* family of compressed formats. It doesn't support compatibility mode, and it never expires, since the host stays as it is.
GpuLimits ==
  [maxTextureDimension1D |-> 8192, maxTextureDimension2D |-> 8192, maxTextureDimension3D |-> 2048, maxTextureArrayLayers |-> 256, maxBindGroups |-> 4,
   maxBindGroupsPlusVertexBuffers |-> 24, maxImmediateSize |-> 64, maxBindingsPerBindGroup |-> 1000, maxDynamicUniformBuffersPerPipelineLayout |-> 8,
   maxDynamicStorageBuffersPerPipelineLayout |-> 4, maxSampledTexturesPerShaderStage |-> 16, maxSamplersPerShaderStage |-> 16,
   maxStorageBuffersPerShaderStage |-> 8, maxStorageBuffersInVertexStage |-> 8, maxStorageBuffersInFragmentStage |-> 8,
   maxStorageTexturesPerShaderStage |-> 4, maxStorageTexturesInVertexStage |-> 4, maxStorageTexturesInFragmentStage |-> 4,
   maxUniformBuffersPerShaderStage |-> 12, maxUniformBufferBindingSize |-> 65536, maxStorageBufferBindingSize |-> 134217728,
   minUniformBufferOffsetAlignment |-> 256, minStorageBufferOffsetAlignment |-> 256, maxVertexBuffers |-> 8, maxBufferSize |-> 268435456,
   maxVertexAttributes |-> 16, maxVertexBufferArrayStride |-> 2048, maxInterStageShaderVariables |-> 16, maxColorAttachments |-> 8,
   maxColorAttachmentBytesPerSample |-> 32, maxComputeWorkgroupStorageSize |-> 16384, maxComputeInvocationsPerWorkgroup |-> 256,
   maxComputeWorkgroupSizeX |-> 256, maxComputeWorkgroupSizeY |-> 256, maxComputeWorkgroupSizeZ |-> 64, maxComputeWorkgroupsPerDimension |-> 65535]
GpuCore == N("core-features-and-limits")
GpuFeatures == <<GpuCore, N("texture-compression-bc")>>
GpuIsLimit(units) == (\A i \in DOMAIN units : units[i] \in 48..57 \cup 65..90 \cup 97..122) /\ WebText(units) \in DOMAIN GpuLimits
\* Whether a device can get a limit that the page asks for. An alignment gets better as it gets smaller.
GpuIsPower(number) == \E power \in 0..31 : NumEqual(number, NumExp(NumFromInt(2), NumFromInt(power)))
GpuIsGranted(units, number) ==
  LET best == NumFromInt(GpuLimits[WebText(units)]) IN
  IF units \in {N("minUniformBufferOffsetAlignment"), N("minStorageBufferOffsetAlignment")} THEN ~NumLess(number, best) /\ GpuIsPower(number) ELSE ~NumLess(best, number)
\* The set-like object that an attribute always returns, with the strings of a list.
GpuSet(s, this, key, name, list) ==
  LET set == Alloc(s, MakeObject(Intrinsic(s, "SetPrototype"), "set", [setData |-> [i \in DOMAIN list |-> Str(list[i])] \o <<>>]))
  IN IF key \in DOMAIN Slots(s, this) THEN Ok(s, Slots(s, this)[key]) ELSE WebSame(set.s, this, key, name, [backing |-> set.v])

Navigator_get_gpu(s, this) == WebSame(s, this, "gpu", "GPU", [realm |-> WebHomeOf(s, this)])
WorkerNavigator_get_gpu(s, this) == Navigator_get_gpu(s, this)
GPU_get_wgslLanguageFeatures(s, this) == GpuSet(s, this, "language", "WGSLLanguageFeatures", <<>>)
GPU_getPreferredCanvasFormat(s, this, a) == Ok(s, Str(N("bgra8unorm")))
GPU_requestAdapter(s, this, a) ==
  LET made == WebAlloc(s, "GPUAdapter", [realm |-> WebHomeOf(s, this), isConsumed |-> FALSE]) IN
  IF a[1]["featureLevel"].value \in {N("core"), N("compatibility")} THEN DeviceAnswer(made.s, made.v) ELSE DeviceAnswer(s, Null)

GPUAdapter_get_features(s, this) == GpuSet(s, this, "featureSet", "GPUSupportedFeatures", GpuFeatures)
GPUAdapter_get_limits(s, this) == WebSame(s, this, "limits", "GPUSupportedLimits", <<>>)
GPUAdapter_get_info(s, this) == WebSame(s, this, "info", "GPUAdapterInfo", <<>>)
GPUAdapterInfo_get_vendor(s, this) == Ok(s, Str(<<>>))
GPUAdapterInfo_get_architecture(s, this) == Ok(s, Str(<<>>))
GPUAdapterInfo_get_device(s, this) == Ok(s, Str(<<>>))
GPUAdapterInfo_get_description(s, this) == Ok(s, Str(<<>>))
GPUAdapterInfo_get_subgroupMinSize(s, this) == Ok(s, IntV(4))
GPUAdapterInfo_get_subgroupMaxSize(s, this) == Ok(s, IntV(128))
GPUAdapterInfo_get_isFallbackAdapter(s, this) == Ok(s, True)
GPUSupportedLimits_get_maxTextureDimension1D(s, this) == Ok(s, IntV(GpuLimits.maxTextureDimension1D))
GPUSupportedLimits_get_maxTextureDimension2D(s, this) == Ok(s, IntV(GpuLimits.maxTextureDimension2D))
GPUSupportedLimits_get_maxTextureDimension3D(s, this) == Ok(s, IntV(GpuLimits.maxTextureDimension3D))
GPUSupportedLimits_get_maxTextureArrayLayers(s, this) == Ok(s, IntV(GpuLimits.maxTextureArrayLayers))
GPUSupportedLimits_get_maxBindGroups(s, this) == Ok(s, IntV(GpuLimits.maxBindGroups))
GPUSupportedLimits_get_maxBindGroupsPlusVertexBuffers(s, this) == Ok(s, IntV(GpuLimits.maxBindGroupsPlusVertexBuffers))
GPUSupportedLimits_get_maxImmediateSize(s, this) == Ok(s, IntV(GpuLimits.maxImmediateSize))
GPUSupportedLimits_get_maxBindingsPerBindGroup(s, this) == Ok(s, IntV(GpuLimits.maxBindingsPerBindGroup))
GPUSupportedLimits_get_maxDynamicUniformBuffersPerPipelineLayout(s, this) == Ok(s, IntV(GpuLimits.maxDynamicUniformBuffersPerPipelineLayout))
GPUSupportedLimits_get_maxDynamicStorageBuffersPerPipelineLayout(s, this) == Ok(s, IntV(GpuLimits.maxDynamicStorageBuffersPerPipelineLayout))
GPUSupportedLimits_get_maxSampledTexturesPerShaderStage(s, this) == Ok(s, IntV(GpuLimits.maxSampledTexturesPerShaderStage))
GPUSupportedLimits_get_maxSamplersPerShaderStage(s, this) == Ok(s, IntV(GpuLimits.maxSamplersPerShaderStage))
GPUSupportedLimits_get_maxStorageBuffersPerShaderStage(s, this) == Ok(s, IntV(GpuLimits.maxStorageBuffersPerShaderStage))
GPUSupportedLimits_get_maxStorageBuffersInVertexStage(s, this) == Ok(s, IntV(GpuLimits.maxStorageBuffersInVertexStage))
GPUSupportedLimits_get_maxStorageBuffersInFragmentStage(s, this) == Ok(s, IntV(GpuLimits.maxStorageBuffersInFragmentStage))
GPUSupportedLimits_get_maxStorageTexturesPerShaderStage(s, this) == Ok(s, IntV(GpuLimits.maxStorageTexturesPerShaderStage))
GPUSupportedLimits_get_maxStorageTexturesInVertexStage(s, this) == Ok(s, IntV(GpuLimits.maxStorageTexturesInVertexStage))
GPUSupportedLimits_get_maxStorageTexturesInFragmentStage(s, this) == Ok(s, IntV(GpuLimits.maxStorageTexturesInFragmentStage))
GPUSupportedLimits_get_maxUniformBuffersPerShaderStage(s, this) == Ok(s, IntV(GpuLimits.maxUniformBuffersPerShaderStage))
GPUSupportedLimits_get_maxUniformBufferBindingSize(s, this) == Ok(s, IntV(GpuLimits.maxUniformBufferBindingSize))
GPUSupportedLimits_get_maxStorageBufferBindingSize(s, this) == Ok(s, IntV(GpuLimits.maxStorageBufferBindingSize))
GPUSupportedLimits_get_minUniformBufferOffsetAlignment(s, this) == Ok(s, IntV(GpuLimits.minUniformBufferOffsetAlignment))
GPUSupportedLimits_get_minStorageBufferOffsetAlignment(s, this) == Ok(s, IntV(GpuLimits.minStorageBufferOffsetAlignment))
GPUSupportedLimits_get_maxVertexBuffers(s, this) == Ok(s, IntV(GpuLimits.maxVertexBuffers))
GPUSupportedLimits_get_maxBufferSize(s, this) == Ok(s, IntV(GpuLimits.maxBufferSize))
GPUSupportedLimits_get_maxVertexAttributes(s, this) == Ok(s, IntV(GpuLimits.maxVertexAttributes))
GPUSupportedLimits_get_maxVertexBufferArrayStride(s, this) == Ok(s, IntV(GpuLimits.maxVertexBufferArrayStride))
GPUSupportedLimits_get_maxInterStageShaderVariables(s, this) == Ok(s, IntV(GpuLimits.maxInterStageShaderVariables))
GPUSupportedLimits_get_maxColorAttachments(s, this) == Ok(s, IntV(GpuLimits.maxColorAttachments))
GPUSupportedLimits_get_maxColorAttachmentBytesPerSample(s, this) == Ok(s, IntV(GpuLimits.maxColorAttachmentBytesPerSample))
GPUSupportedLimits_get_maxComputeWorkgroupStorageSize(s, this) == Ok(s, IntV(GpuLimits.maxComputeWorkgroupStorageSize))
GPUSupportedLimits_get_maxComputeInvocationsPerWorkgroup(s, this) == Ok(s, IntV(GpuLimits.maxComputeInvocationsPerWorkgroup))
GPUSupportedLimits_get_maxComputeWorkgroupSizeX(s, this) == Ok(s, IntV(GpuLimits.maxComputeWorkgroupSizeX))
GPUSupportedLimits_get_maxComputeWorkgroupSizeY(s, this) == Ok(s, IntV(GpuLimits.maxComputeWorkgroupSizeY))
GPUSupportedLimits_get_maxComputeWorkgroupSizeZ(s, this) == Ok(s, IntV(GpuLimits.maxComputeWorkgroupSizeZ))
GPUSupportedLimits_get_maxComputeWorkgroupsPerDimension(s, this) == Ok(s, IntV(GpuLimits.maxComputeWorkgroupsPerDimension))
GPUAdapter_requestDevice(s, this, a) ==
  LET descriptor == a[1]
      asked == descriptor["requiredFeatures"]
      wanted == SelectSeq(descriptor["requiredLimits"], LAMBDA pair : pair[2] # Undefined)
      features == SelectSeq(GpuFeatures, LAMBDA one : one = GpuCore \/ \E i \in DOMAIN asked : asked[i].value = one)
      isServed == \A i \in DOMAIN wanted : IF GpuIsLimit(wanted[i][1].value) THEN GpuIsGranted(wanted[i][1].value, wanted[i][2].value) ELSE FALSE
      lost == StreamNewPromise(SetSlots(s, this, [isConsumed |-> TRUE]))
      made == WebAlloc(lost.s, "GPUDevice", DeviceTarget @@ [realm |-> WebHomeOf(s, this), label |-> descriptor["label"].value, lost |-> lost.v, features |-> features, isLost |-> FALSE, scopes |-> <<>>, mapped |-> <<>>])
      queue == WebAlloc(made.s, "GPUQueue", [device |-> made.v, isValid |-> TRUE, label |-> descriptor["defaultQueue"]["label"].value])
  IN CASE \E i \in DOMAIN asked : asked[i].value \notin Range(GpuFeatures) -> DeviceBad(s)
       [] Slots(s, this).isConsumed \/ ~isServed -> DeviceRefused(s, "OperationError")
       [] OTHER -> DeviceAnswer(SetSlots(queue.s, made.v, [queue |-> queue.v]), made.v)

GPUObjectBase_get_label(s, this) == Ok(s, Str(Slots(s, this).label))
GPUObjectBase_set_label(s, this, v) == Ok(SetSlots(s, this, [label |-> v.value]), Undefined)
GPUDevice_get_features(s, this) == GpuSet(s, this, "featureSet", "GPUSupportedFeatures", Slots(s, this).features)
GPUDevice_get_limits(s, this) == WebSame(s, this, "limits", "GPUSupportedLimits", <<>>)
GPUDevice_get_adapterInfo(s, this) == WebSame(s, this, "info", "GPUAdapterInfo", <<>>)
GPUDevice_get_queue(s, this) == Ok(s, Slots(s, this).queue)
GPUDevice_get_lost(s, this) == Ok(s, Slots(s, this).lost)
GPUDevice_destroy(s, this, a) ==
  LET info == WebAlloc(SetSlots(WebFold(GpuUnmapped, s, Slots(s, this).mapped), this, [isLost |-> TRUE, scopes |-> <<>>]), "GPUDeviceLostInfo", [reason |-> N("destroyed"), message |-> N("The page destroyed the device")])
  IN Ok(IF Slots(s, this).isLost THEN s ELSE DeviceAfter(info.s, Slots(s, this).lost, info.v), Undefined)
GPUDeviceLostInfo_get_reason(s, this) == Ok(s, Str(Slots(s, this).reason))
GPUDeviceLostInfo_get_message(s, this) == Ok(s, Str(Slots(s, this).message))

\* Errors and error scopes (§22). The innermost scope for validation errors keeps the first one, and without such a scope the device gets an event.
GpuInvalid(s, device, message) ==
  LET slots == Slots(s, device)
      fitting == {i \in DOMAIN slots.scopes : slots.scopes[i].filter = N("validation")}
      inner == CHOOSE i \in fitting : \A other \in fitting : other <= i
      error == WebAlloc(s, "GPUValidationError", [message |-> message])
  IN CASE slots.isLost -> s
       [] fitting = {} -> WebAddTimer(error.s, NumFromInt(0), [kind |-> "event", target |-> device, iface |-> "GPUUncapturedErrorEvent", type |-> N("uncapturederror"), init |-> [cancelable |-> True, error |-> error.v]]).s
       [] slots.scopes[inner].error # Null -> s
       [] OTHER -> SetSlots(error.s, device, [scopes |-> [slots.scopes EXCEPT ![inner].error = error.v]])
GPUDevice_pushErrorScope(s, this, a) ==
  LET slots == Slots(s, this) IN Ok(IF slots.isLost THEN s ELSE SetSlots(s, this, [scopes |-> Append(slots.scopes, [filter |-> a[1].value, error |-> Null])]), Undefined)
GPUDevice_popErrorScope(s, this, a) ==
  LET slots == Slots(s, this)
      count == Len(slots.scopes)
  IN CASE slots.isLost -> DeviceAnswer(s, Null)
       [] count = 0 -> DeviceRefused(s, "OperationError")
       [] OTHER -> DeviceAnswer(SetSlots(s, this, [scopes |-> SubSeq(slots.scopes, 1, count - 1)]), slots.scopes[count].error)
GPUError_get_message(s, this) == Ok(s, Str(Slots(s, this).message))
GPUValidationError_new(s, this, a) == Ok(SetSlots(s, this, [message |-> a[1].value]), this)
GPUOutOfMemoryError_new(s, this, a) == GPUValidationError_new(s, this, a)
GPUInternalError_new(s, this, a) == GPUValidationError_new(s, this, a)
GPUUncapturedErrorEvent_get_error(s, this) == WebEventGet(s, this, "error", Null)
