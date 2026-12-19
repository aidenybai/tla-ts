# Dify 1.21.0 exposes secret workflow environment variables in plaintext through the draft API

Dify 1.21.0 stores workflow environment variables with `value_type: "secret"`, but the draft environment-variables read endpoint returns the stored value in plaintext to any workflow editor. The official `langgenius/dify-api:1.21.0` image (`sha256:9b695216a19781423c88a1498d9e8350139d510e7ec47e74ffc234d242c6300a`, created 2026-12-11) was reproduced live: after creating a workflow and storing a secret value, `GET /console/api/apps/<app_id>/workflows/draft/environment-variables` returned the secret verbatim.

## The bug

`EnvironmentVariableCollectionApi.get()` at `api/controllers/console/app/workflow_draft_variable.py:402-423` handles `GET /console/api/apps/<uuid:app_id>/workflows/draft/environment-variables` and returns the result of `_draft_variables().environment_variables(...)` after an editor-role admission check.

In the 1.21.0 implementation, `api/repositories/workflow/draft_variable_repository.py:203-223` constructs each view with `value=variable.value` at line 216 and never masks `SecretVariable` values:

```python
value_type=_environment_value_type(variable, stored_number_types=stored_number_types),
value=variable.value,
```

A fresh official `langgenius/dify-api:1.21.0` stack with Postgres 17 and Redis was tested on non-loopback `172.31.2.11:33254`. The repro initialized the self-hosted instance, signed in as the admin, created a workflow app, synced its draft, stored an environment variable with `value_type: "secret"` and value `INDEPENDENT_DIFY_SECRET_VALUE_9f3a`, and read it back through the draft API:

```console
$ node audit/repro/dify-draft-secret-env-plaintext.mjs
image=langgenius/dify-api@sha256:9b695216a19781423c88a1498d9e8350139d510e7ec47e74ffc234d242c6300a created=2026-12-11T07:48:37.940276016Z
dify listening=http://172.31.2.11:33254 health=200 {"pid": 46, "status": "ok", "version": "1.21.0"}
setup_before={"step":"not_started","setup_at":null} init_status=201 {"result":"success"} setup_status=201 {"result":"success"} login_status=200 {"result":"success","data":null}
app_status=201 app_id=b225bba3-cf50-4153-938e-1fe23a0b6cbd draft_sync_status=200 {"result":"success","hash":"27f5dd8b97a0933012c8e79d95d121949ca5f7c72ebd7f56d7d37767307d995e","updated_at":1797638466}
set_secret_status=200 {"result":"success"} value_type=secret
get_secret_status=200 plaintext_leaked=true response={"items":[{"id":"c2cffb7f-7910-41d5-85cc-ff3e1192330b","type":"env","name":"api_key","description":"independent secret proof","selector":["env","api_key"],"value_type":"secret","value":"INDEPENDENT_DIFY_SECRET_VALUE_9f3a","edited":false,"visible":true,"editable":true}]}
```

Upstream commit `7fc5fddc059c2d8accbe6d7df4e3c447eff0126d` (2026-12-16) masks `SecretVariable` values with `encrypter.full_mask_token()` on draft reads without decrypting stored ciphertexts; follow-up commit `b0184960cf020c3e5d3ff284e8adc033e65bfd0f` (2026-12-18) preserves masked secret values on draft definition writes. Neither is in 1.21.0. OSV PyPI `dify` 1.21.0 returned `{}` and no specific advisory was published at test time.

CVSS 3.1 is **6.5** (`AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N`). Preconditions are an authenticated Dify workspace member in an editing role (`owner`, `admin`, or `editor`) with `RBACPermission.APP_VIEW_LAYOUT` on the app, plus a draft workflow that defines `value_type=secret` environment variables. The finding does not grant unauthenticated access; it exposes secrets that workflow editors are meant to use without reading.

## The model

Secret workflow environment variables must be masked when the draft definition API returns them. The invariant: a secret environment variable read from the draft returns a masked value rather than plaintext.

```ts
let editorSignedIn = false;
let workflowAppCreated = false;
let draftWorkflowSaved = false;
let secretEnvironmentStored = false;
let draftEnvironmentRead = false;
let plaintextSecretReturned = false;
let maskedSecretReturned = false;

export function signInAsWorkflowEditor(): void {
  if (editorSignedIn) return;
  editorSignedIn = true;
}

export function createWorkflowApp(): void {
  if (!editorSignedIn || workflowAppCreated) return;
  workflowAppCreated = true;
}

export function saveDraftWorkflow(): void {
  if (!workflowAppCreated || draftWorkflowSaved) return;
  draftWorkflowSaved = true;
}

export function storeSecretEnvironmentVariable(): void {
  if (!draftWorkflowSaved || secretEnvironmentStored) return;
  secretEnvironmentStored = true;
}

export function readDraftEnvironmentVariables(): void {
  if (!secretEnvironmentStored || draftEnvironmentRead) return;
  draftEnvironmentRead = true;
  plaintextSecretReturned = true;
}

export function secretMaskedOnDraftRead(): boolean {
  return !plaintextSecretReturned || maskedSecretReturned;
}
```

## What TLA-ts found

```text
Error: Invariant secretMaskedOnDraftRead is violated.

State 1: <Initial predicate>
/\ editorSignedIn = FALSE
/\ workflowAppCreated = FALSE
/\ draftWorkflowSaved = FALSE
/\ secretEnvironmentStored = FALSE
/\ draftEnvironmentRead = FALSE
/\ plaintextSecretReturned = FALSE
/\ maskedSecretReturned = FALSE

State 2: <signInAsWorkflowEditor()>
/\ editorSignedIn = TRUE
/\ workflowAppCreated = FALSE
/\ draftWorkflowSaved = FALSE
/\ secretEnvironmentStored = FALSE
/\ draftEnvironmentRead = FALSE
/\ plaintextSecretReturned = FALSE
/\ maskedSecretReturned = FALSE

State 3: <createWorkflowApp()>
/\ editorSignedIn = TRUE
/\ workflowAppCreated = TRUE
/\ draftWorkflowSaved = FALSE
/\ secretEnvironmentStored = FALSE
/\ draftEnvironmentRead = FALSE
/\ plaintextSecretReturned = FALSE
/\ maskedSecretReturned = FALSE

State 4: <saveDraftWorkflow()>
/\ editorSignedIn = TRUE
/\ workflowAppCreated = TRUE
/\ draftWorkflowSaved = TRUE
/\ secretEnvironmentStored = FALSE
/\ draftEnvironmentRead = FALSE
/\ plaintextSecretReturned = FALSE
/\ maskedSecretReturned = FALSE

State 5: <storeSecretEnvironmentVariable()>
/\ editorSignedIn = TRUE
/\ workflowAppCreated = TRUE
/\ draftWorkflowSaved = TRUE
/\ secretEnvironmentStored = TRUE
/\ draftEnvironmentRead = FALSE
/\ plaintextSecretReturned = FALSE
/\ maskedSecretReturned = FALSE

State 6: <readDraftEnvironmentVariables()>
/\ editorSignedIn = TRUE
/\ workflowAppCreated = TRUE
/\ draftWorkflowSaved = TRUE
/\ secretEnvironmentStored = TRUE
/\ draftEnvironmentRead = TRUE
/\ plaintextSecretReturned = TRUE
/\ maskedSecretReturned = FALSE
```

## The fix

Upstream masks secret values when building draft environment-variable views and keeps the mask out of decryption paths:

```diff
--- a/api/repositories/workflow/draft_variable_repository.py
+++ b/api/repositories/workflow/draft_variable_repository.py
@@ -13,6 +13,8 @@
 from sqlalchemy.orm import Session, sessionmaker

 from core.app.file_access import FileAccessControllerProtocol
+from core.helper import encrypter
+from core.workflow.environment_variables import load_environment_variables
 from core.workflow.llm_environment_variable import LLMEnvironmentVariable, environment_variable_value_type
 from domain.workflow.draft_variables import DraftVariableGroup
 from enums import WorkflowKind
@@ -21,7 +23,7 @@
 from factories.variable_factory import TypeMismatchError, UnsupportedSegmentTypeError, build_segment_with_type
 from graphon.file import File
 from graphon.nodes import BuiltinNodeTypes
-from graphon.variables import VariableBase
+from graphon.variables import SecretVariable, VariableBase
 from graphon.variables.segments import ArrayFileSegment, FileSegment, Segment
 from graphon.variables.types import SegmentType
 from libs.datetime_utils import naive_utc_now
@@ -203,24 +205,46 @@ def list_conversation_with_defaults(
     def environment_variables(
         self, *, workspace_id: str, workflow_id: str, stored_number_types: bool
     ) -> tuple[EnvironmentVariableView, ...]:
+        """List the draft's environment variables with secret values masked without decrypting ciphertexts.
+
+        Preconditions: ``workspace_id`` and ``workflow_id`` address a workflow row in the workspace.
+        Postconditions: closes the read session before parsing variables, validates every stored
+        environment variable mapping, masks every ``SecretVariable`` value with
+        ``encrypter.full_mask_token()`` without invoking tenant key decryption, and raises
+        ``DraftWorkflowMissingError`` if no matching workflow row exists.
+        """
         with self._session_factory() as session:
-            workflow = _require_workflow(session, tenant_id=workspace_id, workflow_id=workflow_id)
-            return tuple(
-                EnvironmentVariableView(
-                    id=variable.id,
-                    type=_ENVIRONMENT_VARIABLE_TYPE,
-                    name=variable.name,
-                    description=variable.description,
-                    selector=tuple(variable.selector),
-                    value_type=_environment_value_type(variable, stored_number_types=stored_number_types),
-                    value=variable.value,
-                    # Environment variables are definitions of the draft, not tracked debug values.
-                    edited=False,
-                    visible=True,
-                    editable=True,
+            row = session.execute(
+                select(Workflow._environment_variables).where(
+                    Workflow.id == workflow_id,
+                    Workflow.tenant_id == workspace_id,
                 )
-                for variable in workflow.environment_variables
+            ).one_or_none()
+            if row is None:
+                raise DraftWorkflowMissingError
+            serialized_variables: str | None = row[0]
+
+        variables = load_environment_variables(
+            tenant_id=workspace_id,
+            serialized_variables=serialized_variables,
+            decrypt_token=_mask_secret_token,
+        )
+        return tuple(
+            EnvironmentVariableView(
+                id=variable.id,
+                type=_ENVIRONMENT_VARIABLE_TYPE,
+                name=variable.name,
+                description=variable.description,
+                selector=tuple(variable.selector),
+                value_type=_environment_value_type(variable, stored_number_types=stored_number_types),
+                value=_environment_variable_value(variable),
+                # Environment variables are definitions of the draft, not tracked debug values.
+                edited=False,
+                visible=True,
+                editable=True,
             )
+            for variable in variables
+        )

     def _parse(self, tenant_id: str, value_type: SegmentType, raw: object) -> Segment:
         """Build the typed value a member submitted for a variable of ``value_type``."""
@@ -318,6 +342,19 @@ def _scope_criteria(scope: DraftVariableScope) -> list[ColumnElement[bool]]:
     return criteria


+def _mask_secret_token(*, tenant_id: str, token: str) -> str:
+    """Substitute the fixed mask for stored secret ciphertext without decrypting it."""
+    del tenant_id, token
+    return encrypter.full_mask_token()
+
+
+def _environment_variable_value(variable: VariableBase) -> object:
+    """Return the exposed value of an environment variable, keeping secrets masked."""
+    if isinstance(variable, SecretVariable):
+        return encrypter.full_mask_token()
+    return variable.value
+
+
 def _environment_value_type(variable: VariableBase, *, stored_number_types: bool) -> str:
     if stored_number_types and not isinstance(variable, LLMEnvironmentVariable):
         return str(variable.value_type.value)
--- a/api/services/workflow/draft_variables/contracts.py
+++ b/api/services/workflow/draft_variables/contracts.py
@@ -78,7 +78,10 @@ class DraftVariablePage:

 @dataclass(frozen=True, slots=True)
 class EnvironmentVariableView:
-    """An environment variable defined on the draft, shaped like a draft variable for the inspector."""
+    """An environment variable defined on the draft, shaped like a draft variable for the inspector.
+
+    Secret environment variables carry a fixed mask string in ``value`` and never expose plaintext.
+    """

     id: str
     type: str
@@ -144,10 +147,15 @@ def delete_all(self, scope: DraftVariableScope) -> None:
     def environment_variables(
         self, *, workspace_id: str, workflow_id: str, stored_number_types: bool
     ) -> tuple[EnvironmentVariableView, ...]:
-        """List the draft's environment variables.
-
-        With ``stored_number_types`` a numeric variable reports ``integer`` or ``float`` instead of
-        ``number``. Raise ``DraftWorkflowMissingError`` when the draft no longer exists.
+        """List the draft's environment variables with secret values masked.
+
+        Preconditions: ``workspace_id`` and ``workflow_id`` identify a draft workflow owned by the
+        workspace.
+        Postconditions: returns every defined environment variable in definition order with secret
+        values replaced by a fixed mask and without mutating stored state; with
+        ``stored_number_types`` numeric variables report ``integer`` or ``float`` instead of
+        ``number``. Raises ``DraftWorkflowMissingError`` when the draft no longer exists in
+        ``workspace_id``.
         """
         ...

```
