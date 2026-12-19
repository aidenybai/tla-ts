# Agent Zero v3 ships without login and loads user-written Python API routes as root

The official `agent0ai/agent-zero:v3` image (`sha256:9ba31a8a13a1075c212d85c22949f3b3ad84c06d8b06a63b6bcabbbeef791a76`, created 2026-12-18) runs with authentication disabled unless `AUTH_LOGIN` and `AUTH_PASSWORD` are configured. A remote caller can bootstrap a CSRF token, read arbitrary files through `/api/edit_work_dir_file`, write a Python handler into `/a0/usr/api/`, and execute commands as `uid=0(root)` through the dynamically loaded route. The bundled Tuxee desktop gateway also accepts the unauthenticated session and reports the root user.

## The bug

In the official image, `/a0/usr/.env` contains only the runtime id, generated `ROOT_PASSWORD`, UTC offset and allowed origins. `get_credentials_hash()` at `helpers/login.py:5-12` returns `None` when both credentials are absent:

```python
if user == "" or (user is None and not password):
    return None
```

`requires_auth()` at `helpers/api.py:174-186` treats that empty hash as an authenticated caller:

```python
user_pass_hash = login.get_credentials_hash()
if not user_pass_hash:
    return await f(*args, **kwargs)
```

`GET /api/csrf_token` is exempt from auth as `requires_csrf()` defaults to `requires_auth()` (`helpers/api.py:56-57`). Its `initialize_allowed_origins` at `api/csrf_token.py:116-143` also persists the first non-localhost request `Origin` into `ALLOWED_ORIGINS` when login is disabled.

`EditWorkDirFile` at `api/edit_work_dir_file.py:23-58` reads and writes arbitrary absolute paths with `FileBrowser`. The browser's `base_dir` is `Path("/")` (`helpers/file_browser.py:94-95`); `get_full_path` (`lines 461-466`) resolves against `/`, and `save_text_file` (`lines 393-406`) only checks that the resolved path starts with `/`. Writing `/a0/usr/api/<name>.py` places a handler where `register_api_route` at `helpers/api.py:205-248` loads user handlers with `load_classes_from_file` and executes `process()` in the Agent Zero process, which runs as root.

On a fresh image at non-loopback `172.31.2.11:33251`, the unauthenticated proof read `/etc/passwd` and `/a0/usr/.env` (including `ROOT_PASSWORD`), confirmed `ALLOWED_ORIGINS` was poisoned with the supplied origin, wrote `/a0/usr/api/pwn_verify.py`, and invoked it:

```console
$ node audit/repro/agent-zero-v3-unauth-root-rce.mjs
image=agent0ai/agent-zero@sha256:9ba31a8a13a1075c212d85c22949f3b3ad84c06d8b06a63b6bcabbbeef791a76 created=2026-12-18T13:40:15.491852764Z
agent_zero listening=http://172.31.2.11:33251
unauthenticated_root_page_status=200 contains_agent_zero=true
unauthenticated_csrf_status=200 token_issued=true runtime_id=a4ba900fd2736b4b
unauthenticated_read_etc_passwd_status=200 contains_root_entry=true
unauthenticated_read_env_status=200 root_password_present=true allowed_origins_poisoned=true
write_dynamic_route_status=200 response={"ok":true}
dynamic_route_post_status=200 response={"id": "uid=0(root) gid=0(root) groups=0(root)", "marker": true}
tuxee_root_me_status=200 user={"name":"root","home":"/root","uid":0,"gid":0}
```

The Tuxee desktop gateway at `/desktop/tuxee/` is also authorized when login is disabled (`helpers/virtual_desktop_routes.py:375-378`) and auto-logs into the root desktop using `ROOT_PASSWORD` (`plugins/_desktop/helpers/gateway.py:115`).

No upstream fix was present in the `v3` image or `pre-v3.7` release at test time. OSV queries for PyPI/npm `agent-zero` version `3.7` returned `{}` and no published advisory was found.

CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`). Preconditions are a default image with no `AUTH_LOGIN`/`AUTH_PASSWORD` and a reachable HTTP port. Configuring login materially changes the threat model. The score is conservative with `S:U`; scope-changed scoring could reach 10.0 because the process runs as root and exposes the desktop.

## The model

An API handler that reads server files and executes root commands must require an authenticated caller. The invariant: root command execution is reachable only after authentication.

```ts
let serverStarted = false;
let loginConfigured = false;
let authenticated = false;
let csrfIssued = false;
let fileContentRead = false;
let handlerWritten = false;
let rootCommandExecuted = false;

export function startWithDefaultEnv(): void {
  if (serverStarted) return;
  serverStarted = true;
}

export function enableLogin(): void {
  if (!serverStarted || loginConfigured) return;
  loginConfigured = true;
}

export function authenticate(): void {
  if (!loginConfigured || authenticated) return;
  authenticated = true;
}

export function issueCsrfTokenWithoutLogin(): void {
  if (!serverStarted || loginConfigured || csrfIssued) return;
  csrfIssued = true;
}

export function readArbitraryFile(): void {
  if (!csrfIssued || fileContentRead) return;
  fileContentRead = true;
}

export function writeApiHandler(): void {
  if (!fileContentRead || handlerWritten) return;
  handlerWritten = true;
}

export function executeRootCommand(): void {
  if (!handlerWritten || rootCommandExecuted) return;
  rootCommandExecuted = true;
}

export function rootExecutionRequiresAuthentication(): boolean {
  return !rootCommandExecuted || authenticated;
}
```

## What TLA-ts found

```text
Error: Invariant rootExecutionRequiresAuthentication is violated.

State 1: <Initial predicate>
/\ serverStarted = FALSE
/\ loginConfigured = FALSE
/\ authenticated = FALSE
/\ csrfIssued = FALSE
/\ fileContentRead = FALSE
/\ handlerWritten = FALSE
/\ rootCommandExecuted = FALSE

State 2: <startWithDefaultEnv()>
/\ serverStarted = TRUE
/\ loginConfigured = FALSE
/\ authenticated = FALSE
/\ csrfIssued = FALSE
/\ fileContentRead = FALSE
/\ handlerWritten = FALSE
/\ rootCommandExecuted = FALSE

State 3: <issueCsrfTokenWithoutLogin()>
/\ serverStarted = TRUE
/\ loginConfigured = FALSE
/\ authenticated = FALSE
/\ csrfIssued = TRUE
/\ fileContentRead = FALSE
/\ handlerWritten = FALSE
/\ rootCommandExecuted = FALSE

State 4: <readArbitraryFile()>
/\ serverStarted = TRUE
/\ loginConfigured = FALSE
/\ authenticated = FALSE
/\ csrfIssued = TRUE
/\ fileContentRead = TRUE
/\ handlerWritten = FALSE
/\ rootCommandExecuted = FALSE

State 5: <writeApiHandler()>
/\ serverStarted = TRUE
/\ loginConfigured = FALSE
/\ authenticated = FALSE
/\ csrfIssued = TRUE
/\ fileContentRead = TRUE
/\ handlerWritten = TRUE
/\ rootCommandExecuted = FALSE

State 6: <executeRootCommand()>
/\ serverStarted = TRUE
/\ loginConfigured = FALSE
/\ authenticated = FALSE
/\ csrfIssued = TRUE
/\ fileContentRead = TRUE
/\ handlerWritten = TRUE
/\ rootCommandExecuted = TRUE
```

## The fix

No upstream fix was published for the tested image. A minimal fail-closed change is to require configured credentials before serving API handlers unless the operator explicitly opts into unauthenticated access:

```diff
--- a/helpers/api.py
+++ b/helpers/api.py
@@ -175,10 +175,12 @@ def requires_auth(f):
     @wraps(f)
     async def decorated(*args, **kwargs):
-        from helpers import login
+        from helpers import dotenv, login

         user_pass_hash = login.get_credentials_hash()
         if not user_pass_hash:
-            return await f(*args, **kwargs)
+            if dotenv.get_dotenv_value("ALLOW_INSECURE_NO_AUTH") == "1":
+                return await f(*args, **kwargs)
+            return Response("Authentication is not configured.", 503, {})
         if session.get("authentication") != user_pass_hash:
             return redirect(url_for("login_handler", next=get_current_request_next_url()))
         return await f(*args, **kwargs)
```
