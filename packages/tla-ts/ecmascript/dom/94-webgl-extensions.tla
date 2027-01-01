\* The extensions of WebGL 1.0 that are parts of WebGL 2.0 (https://registry.khronos.org/webgl/extensions/). Their objects have the slot context. A member does
\* nothing while the context is lost, and is an error for an object that the page got before the loss.
GlOldExtensions ==
  << [units |-> N("ANGLE_instanced_arrays"), name |-> "ANGLE_instanced_arrays"], [units |-> N("EXT_blend_minmax"), name |-> "EXT_blend_minmax"], [units |-> N("OES_element_index_uint"), name |-> "OES_element_index_uint"],
     [units |-> N("OES_standard_derivatives"), name |-> "OES_standard_derivatives"], [units |-> N("OES_vertex_array_object"), name |-> "OES_vertex_array_object"] >>
GlHasSlopes(s, this) == GlIsTwo(s, this) \/ GlHas(s, this, "OES_standard_derivatives")
GlOldFact(s, this, name) == IF name = GLenum.VERTEX_ARRAY_BINDING /\ GlHas(s, this, "OES_vertex_array_object") THEN Ok(s, Slots(s, this).array) ELSE Absent
GlExtended(s, extension, name, a, Run(_, _)) ==
  LET context == Slots(s, extension).context
      isOurs == IF GlHas(s, context, name) THEN Slots(s, context).extensions[name] = extension ELSE FALSE
  IN IF Slots(s, context).loss # Absent THEN Ok(s, Undefined) ELSE IF ~isOurs THEN GlFail(s, context, GLenum.INVALID_OPERATION) ELSE Run(context, a)

\* A draw of instances needs an array whose values change from vertex to vertex.
GlIsAllDivided(s, this) ==
  LET program == GlGet(s, this, GLenum.CURRENT_PROGRAM)
      made == IF program = Null THEN Absent ELSE Slots(s, program).made
      used == UNION {LET one == made.attributes[k] IN {one.location + c : c \in 0..(GlColumns(one.type) - 1)} : k \in DOMAIN made.attributes}
      arrays == GlArrays(s, this).list
      read == {location \in used : arrays[location + 1].isEnabled}
  IN IF made = Absent THEN FALSE ELSE read # {} /\ \A location \in read : arrays[location + 1].divisor > 0
ANGLE_instanced_arrays_drawArraysInstancedANGLE(s, this, a) ==
  GlExtended(s, this, "ANGLE_instanced_arrays", a, LAMBDA context, given : IF GlIsAllDivided(s, context) THEN GlFail(s, context, GLenum.INVALID_OPERATION) ELSE GlArraysDraw(s, context, GlInt(given[1]), GlInt(given[2]), GlInt(given[3]), GlInt(given[4])))
ANGLE_instanced_arrays_drawElementsInstancedANGLE(s, this, a) ==
  GlExtended(s, this, "ANGLE_instanced_arrays", a, LAMBDA context, given : IF GlIsAllDivided(s, context) THEN GlFail(s, context, GLenum.INVALID_OPERATION) ELSE GlElementsDraw(s, context, GlInt(given[1]), GlInt(given[2]), GlInt(given[3]), GlBytes(given[4]), GlInt(given[5])))
ANGLE_instanced_arrays_vertexAttribDivisorANGLE(s, this, a) == GlExtended(s, this, "ANGLE_instanced_arrays", a, LAMBDA context, given : WebGL2RenderingContextBase_vertexAttribDivisor(s, context, given))

OES_vertex_array_object_createVertexArrayOES(s, this, a) == LET made == GlMake(s, Slots(s, this).context, "WebGLVertexArrayObjectOES", [isBound |-> FALSE, arrays |-> GlArraysStart]) IN Ok(made.s, made.v)
OES_vertex_array_object_isVertexArrayOES(s, this, a) == Ok(s, GlIsKnown(s, Slots(s, this).context, a[1]))
OES_vertex_array_object_bindVertexArrayOES(s, this, a) == GlExtended(s, this, "OES_vertex_array_object", a, LAMBDA context, given : WebGL2RenderingContextBase_bindVertexArray(s, context, given))
OES_vertex_array_object_deleteVertexArrayOES(s, this, a) == GlExtended(s, this, "OES_vertex_array_object", a, LAMBDA context, given : WebGL2RenderingContextBase_deleteVertexArray(s, context, given))
