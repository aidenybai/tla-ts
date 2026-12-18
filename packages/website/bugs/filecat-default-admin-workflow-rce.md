# FileCat 7.62.4 ships default admin/admin credentials and lets a workflow escape its node:vm sandbox to run OS commands

`filecat@7.62.4` listens on all interfaces by default and initializes its root account with the documented `admin`/`admin` password when no password is configured. The root account can save and start `.act` workflow files. Workflow `run-js` steps evaluate attacker-controlled JavaScript with `node:vm`, whose context is not a security boundary; `this.constructor.constructor('return process')()` reaches the host process and runs arbitrary OS commands. The default root user has an empty shell-command allowlist, and the `run-js` path bypasses that allowlist and writes outside the configured file root.

## The bug

The server calls `server.listen(Env.port, ...)` with no host argument (`src/main/main.ts:386`), so it binds wildcard IPv4/IPv6. The shipped `env` file sets `username=admin` and `password=admin` (`env:10-11`), `README.md:165` documents the default credentials, and `root_init` falls back to `"admin"` when no password is configured (`src/main/domain/user/user.service.ts:352-371`):

```ts
let root_password = DataUtil.get(data_common_key.password);
if(!root_password) {
    // 如果以前没有设置密码 使用环境变量的
    root_password = Env.password;
    if(!root_password) {
        // 环境变量也没有密码使用 admin
        root_password = "admin";
    }
}
```

`POST /api/user/login` compares the password hash and returns a bearer token (`src/main/domain/user/user.controller.ts:40-82`); there is no forced password change. The root account bypasses fine-grained auth checks (`user.service.ts:573-577`).

Authenticated `POST /api/file/save/:path` saves text files such as workflows (`src/main/domain/file/file.controller.ts:141-149`), and `POST /api/file/workflow/act` validates the token and starts the workflow (`file.controller.ts:410-433`). `workflow.service.ts:383-384` invokes `run_code_js_by_step` for a `run-js` step, which renders the YAML string with Mustache and evaluates it in a `node:vm` context (`src/main/domain/file/workflow/workflow.util.ts:21-40,72-86`):

```ts
const sandbox_context = vm.createContext({
    ...sandbox,
    "filecat_env": filecat_env
});
const result = vm.runInContext(js_code, sandbox_context)
```

The sandbox object only copies `fetch` and `sys_env`, but Node's `vm` context still exposes host intrinsics through the prototype chain. A workflow with `run-js: >- !!this.constructor.constructor('return process')().getBuiltinModule('child_process').execSync('...')` escapes to `process` and executes the command as the FileCat server user, even though the default root user's `access_cmd` list blocks ordinary `run:` shell steps.

A fresh `filecat@7.62.4` install reproduced the full chain over non-loopback `172.31.2.11:33240`. Wrong-password login returns `login error`; no-auth and invalid-token workflow triggers return failure and leave the marker absent; default `admin`/`admin` login returns a token that saves and starts the workflow and creates the marker:

```console
$ FILE_CAT_PACKAGE_DIR=…/node_modules/filecat node audit/repro/filecat-default-admin-workflow-rce.mjs
listener=http://172.31.2.11:33240
wrongPasswordStatus=200 body={"code":2,"message":"login error"}
defaultLoginStatus=200 body={"code":0,"data":"c8S4OzgJ8b0IfL70nu1wJAiaIe1OpzPLCn6MjG2SiMG7B6moz4JROuKlfRdX"}
saveStatus=200 body={"code":0,"data":"1"}
noAuthTriggerStatus=200 body={"code":2,"message":"失败"} markerAfterNoAuth=ABSENT
invalidTokenTriggerStatus=200 body={"code":2,"message":"失败"} markerAfterInvalidToken=ABSENT
authTriggerStatus=200 body={"code":0,"data":"/tmp/filecat-repro-WZqNqj/rce-proof.act"}
marker="uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)\nRCE_OK"
```

`filecat@7.62.4` is the latest npm release as of 2026-12-18 (published `2026-12-18T04:06:00Z`); OSV returned `{}` for version `7.62.4`. Existing GitHub advisories for `xiaobaidadada/filecat` cover older RAR Zip Slip and authenticated `gitFileContent` command injection fixed in `7.58.0`, not this chain. The default credentials are documented and can be changed with `--password`, the `env` file, or `reset_root_password`, and no forced-change flow exists. CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`) for a fresh deployment with the default password unchanged; the post-authentication `run-js` escape alone scores **8.8** (`PR:L`). This is not 10.0 because the command runs inside the FileCat process as its OS user and the `PR:N` path depends on unchanged default credentials.

## The model

A fresh install must not accept a public default password for its root account. The invariant: code execution requires the default credentials to have been changed.

```ts
let defaultCredentialsActive = false;
let authenticated = false;
let workflowSaved = false;
let workflowStarted = false;
let codeExecuted = false;

export function startFreshInstall(): void {
  if (defaultCredentialsActive) return;
  defaultCredentialsActive = true;
}

export function loginWithDefaultAdmin(): void {
  if (!defaultCredentialsActive || authenticated) return;
  authenticated = true;
}

export function saveWorkflow(): void {
  if (!authenticated || workflowSaved) return;
  workflowSaved = true;
}

export function triggerWorkflow(): void {
  if (!workflowSaved || workflowStarted) return;
  workflowStarted = true;
}

export function escapeVmSandbox(): void {
  if (!workflowStarted || codeExecuted) return;
  codeExecuted = true;
}

export function codeExecutionRequiresChangedDefaultCredentials(): boolean {
  return !codeExecuted || !defaultCredentialsActive;
}
```

## What TLA-ts found

```text
Error: Invariant codeExecutionRequiresChangedDefaultCredentials is violated.

State 1: <Initial predicate>
/\ defaultCredentialsActive = FALSE
/\ authenticated = FALSE
/\ workflowSaved = FALSE
/\ workflowStarted = FALSE
/\ codeExecuted = FALSE

State 2: <startFreshInstall()>
/\ defaultCredentialsActive = TRUE
/\ authenticated = FALSE
/\ workflowSaved = FALSE
/\ workflowStarted = FALSE
/\ codeExecuted = FALSE

State 3: <loginWithDefaultAdmin()>
/\ defaultCredentialsActive = TRUE
/\ authenticated = TRUE
/\ workflowSaved = FALSE
/\ workflowStarted = FALSE
/\ codeExecuted = FALSE

State 4: <saveWorkflow()>
/\ defaultCredentialsActive = TRUE
/\ authenticated = TRUE
/\ workflowSaved = TRUE
/\ workflowStarted = FALSE
/\ codeExecuted = FALSE

State 5: <triggerWorkflow()>
/\ defaultCredentialsActive = TRUE
/\ authenticated = TRUE
/\ workflowSaved = TRUE
/\ workflowStarted = TRUE
/\ codeExecuted = FALSE

State 6: <escapeVmSandbox()>
/\ defaultCredentialsActive = TRUE
/\ authenticated = TRUE
/\ workflowSaved = TRUE
/\ workflowStarted = TRUE
/\ codeExecuted = TRUE
```

## The fix

Generate a random initial password when no password is configured instead of falling back to `admin`:

```diff
--- a/src/main/domain/user/user.service.ts
+++ b/src/main/domain/user/user.service.ts
@@ -364,9 +364,9 @@ export class UserService {
                 let root_password = DataUtil.get(data_common_key.password);
                 if(!root_password) {
                     // 如果以前没有设置密码 使用环境变量的
                     root_password = Env.password;
                     if(!root_password) {
-                        // 环境变量也没有密码使用 admin
-                        root_password = "admin";
+                        root_password = (await import("node:crypto")).randomBytes(24).toString("base64url");
+                        console.log(`Generated initial admin password: ${root_password}`);
                     }
                 }
```

Workflows that run `run-js` should also be disabled by default or executed in an isolated process, since `node:vm` is not a security boundary and the default root account has no shell-command allowlist.
