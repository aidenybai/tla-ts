// Node-API glue: loads a dylib with the tla_open/tla_call/tla_close ABI. Works in Node and Bun.
#include <dlfcn.h>
#include <node_api.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
typedef void *(*open_fn)(const uint8_t *, size_t, uint32_t, uint8_t *, size_t);
typedef int64_t (*call_fn)(void *, uint32_t, uint32_t, uint32_t, uint32_t, uint32_t, const uint8_t *, size_t);
typedef void (*close_fn)(void *);
typedef struct { open_fn open; call_fn call; close_fn close; void *bridge; } slot;
static slot slots[64];
static int used = 0;
static char text[1 << 20];

// open(path, arguments, lazy, out: Uint8Array) -> slot, or -1
static napi_value Open(napi_env env, napi_callback_info info) {
  size_t argc = 4; napi_value argv[4]; napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  char path[4096]; size_t length; napi_get_value_string_utf8(env, argv[0], path, sizeof path, &length);
  napi_get_value_string_utf8(env, argv[1], text, sizeof text, &length);
  uint32_t lazy; napi_get_value_uint32(env, argv[2], &lazy);
  void *out; size_t capacity; napi_get_typedarray_info(env, argv[3], NULL, &capacity, &out, NULL, NULL);
  napi_value result; int32_t id = -1;
  void *library = dlopen(path, RTLD_NOW | RTLD_LOCAL);
  if (!library) { napi_throw_error(env, NULL, dlerror()); return NULL; }
  slot *s = &slots[used];
  s->open = (open_fn)dlsym(library, "tla_open"); s->call = (call_fn)dlsym(library, "tla_call"); s->close = (close_fn)dlsym(library, "tla_close");
  s->bridge = s->open((uint8_t *)text, length, lazy, out, capacity);
  if (s->bridge) id = used++;
  napi_create_int32(env, id, &result); return result;
}
// call(slot, op, a, b, c, d, text?) -> number
static napi_value Call(napi_env env, napi_callback_info info) {
  size_t argc = 7; napi_value argv[7]; napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  uint32_t n[6]; for (int i = 0; i < 6; i++) napi_get_value_uint32(env, argv[i], &n[i]);
  size_t length = 0; if (argc > 6) { napi_valuetype t; napi_typeof(env, argv[6], &t); if (t == napi_string) napi_get_value_string_utf8(env, argv[6], text, sizeof text, &length); }
  slot *s = &slots[n[0]];
  napi_value result; napi_create_double(env, (double)s->call(s->bridge, n[1], n[2], n[3], n[4], n[5], (uint8_t *)text, length), &result); return result;
}
static napi_value Close(napi_env env, napi_callback_info info) {
  size_t argc = 1; napi_value argv[1]; napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  uint32_t id; napi_get_value_uint32(env, argv[0], &id); slots[id].close(slots[id].bridge); return NULL;
}
NAPI_MODULE_INIT() {
  napi_value f;
  napi_create_function(env, "open", NAPI_AUTO_LENGTH, Open, NULL, &f); napi_set_named_property(env, exports, "open", f);
  napi_create_function(env, "call", NAPI_AUTO_LENGTH, Call, NULL, &f); napi_set_named_property(env, exports, "call", f);
  napi_create_function(env, "close", NAPI_AUTO_LENGTH, Close, NULL, &f); napi_set_named_property(env, exports, "close", f);
  return exports;
}
