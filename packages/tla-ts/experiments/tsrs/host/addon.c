// Node-API glue between the tsrs SDK's SyncTransport and libtsrs_inproc.dylib.
#include <dlfcn.h>
#include <node_api.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
typedef void (*callback_fn)(void *, const uint8_t *, size_t, const uint8_t *, size_t);
typedef void *(*open_fn)(const uint8_t *, size_t, callback_fn, void *);
typedef int32_t (*request_fn)(void *, const uint8_t *, size_t, const uint8_t *, size_t, const uint8_t **, size_t *);
typedef void (*reply_fn)(void *, int32_t, const uint8_t *, size_t);
typedef void (*close_fn)(void *);
typedef struct { napi_env env; napi_ref callback; void *bridge; } session;
static open_fn open_; static request_fn request_; static reply_fn reply_; static close_fn close_;

static char *text_of(napi_env env, napi_value value, char *small, size_t capacity, size_t *length) {
  napi_get_value_string_utf8(env, value, small, capacity, length);
  if (*length < capacity - 1) return small;
  napi_get_value_string_utf8(env, value, NULL, 0, length);
  char *big = malloc(*length + 1); napi_get_value_string_utf8(env, value, big, *length + 1, length); return big;
}
static void on_callback(void *user, const uint8_t *name, size_t name_length, const uint8_t *params, size_t params_length) {
  session *s = user; napi_env env = s->env; napi_handle_scope scope; napi_open_handle_scope(env, &scope);
  napi_value fn, self, argv[2], result; napi_get_reference_value(env, s->callback, &fn); napi_get_undefined(env, &self);
  napi_create_string_utf8(env, (const char *)name, name_length, &argv[0]); napi_create_string_utf8(env, (const char *)params, params_length, &argv[1]);
  char small[4096]; size_t length;
  if (napi_call_function(env, self, fn, 2, argv, &result) == napi_ok) { char *text = text_of(env, result, small, sizeof small, &length); reply_(s->bridge, 0, (uint8_t *)text, length); if (text != small) free(text); }
  else { napi_value error; napi_get_and_clear_last_exception(env, &error); reply_(s->bridge, 1, (uint8_t *)"callback threw", 14); }
  napi_close_handle_scope(env, scope);
}
// open(path, config, callback) -> external
static napi_value Open(napi_env env, napi_callback_info info) {
  size_t argc = 3; napi_value argv[3]; napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  char path[4096], config[8192]; size_t length; napi_get_value_string_utf8(env, argv[0], path, sizeof path, &length);
  void *library = dlopen(path, RTLD_NOW | RTLD_LOCAL); if (!library) { napi_throw_error(env, NULL, dlerror()); return NULL; }
  open_ = (open_fn)dlsym(library, "tsrs_open"); request_ = (request_fn)dlsym(library, "tsrs_request"); reply_ = (reply_fn)dlsym(library, "tsrs_reply"); close_ = (close_fn)dlsym(library, "tsrs_close");
  napi_get_value_string_utf8(env, argv[1], config, sizeof config, &length);
  session *s = calloc(1, sizeof *s); s->env = env; napi_create_reference(env, argv[2], 1, &s->callback);
  s->bridge = open_((uint8_t *)config, length, on_callback, s);
  if (!s->bridge) { napi_throw_error(env, NULL, "tsrs_open failed"); return NULL; }
  napi_value result; napi_create_external(env, s, NULL, NULL, &result); return result;
}
// request(session, method, payload: string | Uint8Array, binary) -> string | Uint8Array
static napi_value Request(napi_env env, napi_callback_info info) {
  size_t argc = 4; napi_value argv[4]; napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  session *s; napi_get_value_external(env, argv[0], (void **)&s);
  char method[128], small[4096]; size_t method_length, length; napi_get_value_string_utf8(env, argv[1], method, sizeof method, &method_length);
  napi_valuetype type; napi_typeof(env, argv[2], &type); char *text;
  if (type == napi_string) text = text_of(env, argv[2], small, sizeof small, &length);
  else { void *data; napi_get_typedarray_info(env, argv[2], NULL, &length, &data, NULL, NULL); text = data; }
  const uint8_t *out; size_t out_length;
  int32_t status = request_(s->bridge, (uint8_t *)method, method_length, (uint8_t *)text, length, &out, &out_length);
  if (type == napi_string && text != small) free(text);
  napi_value result;
  if (status == 2) { char *message = malloc(out_length + 1); memcpy(message, out, out_length); message[out_length] = 0; napi_throw_error(env, NULL, message); free(message); return NULL; }
  bool binary; napi_get_value_bool(env, argv[3], &binary);
  if (binary) { void *data; napi_value buffer; napi_create_arraybuffer(env, out_length, &data, &buffer); memcpy(data, out, out_length); napi_create_typedarray(env, napi_uint8_array, out_length, buffer, 0, &result); }
  else napi_create_string_utf8(env, (const char *)out, out_length, &result);
  return result;
}
static napi_value Close(napi_env env, napi_callback_info info) {
  size_t argc = 1; napi_value argv[1]; napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  session *s; napi_get_value_external(env, argv[0], (void **)&s); close_(s->bridge); napi_delete_reference(env, s->callback); free(s); return NULL;
}
NAPI_MODULE_INIT() {
  napi_value f;
  napi_create_function(env, "open", NAPI_AUTO_LENGTH, Open, NULL, &f); napi_set_named_property(env, exports, "open", f);
  napi_create_function(env, "request", NAPI_AUTO_LENGTH, Request, NULL, &f); napi_set_named_property(env, exports, "request", f);
  napi_create_function(env, "close", NAPI_AUTO_LENGTH, Close, NULL, &f); napi_set_named_property(env, exports, "close", f);
  return exports;
}
