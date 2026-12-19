# Keycloak 26.8.3 bypasses pending required actions with a consent POST without session_code

`quay.io/keycloak/keycloak:26.8.3`, released 2026-12-15, skips pending required actions such as `CONFIGURE_TOTP` when an authenticated first-factor user sends a POST to `/realms/{realm}/login-actions/consent` without a `session_code`. The consent handler treats the missing code as a non-action page refresh and completes login instead of requiring `OAUTH_GRANT`, issuing an authorization code and tokens while the required action remains pending. The upstream issue title names this `CVE-2026-133221`; no OSV or GitHub advisory entry was published at test time.

## The bug

In the `26.8.3` tag, `LoginActionsService.processConsent` at `services/src/main/java/org/keycloak/services/resources/LoginActionsService.java:1075-1085` reads only `SESSION_CODE`:

```java
public Response processConsent() {
    MultivaluedMap<String, String> formData = request.getDecodedFormParameters();
    event.event(EventType.LOGIN);
    String code = formData.getFirst(SESSION_CODE);
    String clientId = session.getContext().getUri().getQueryParameters().getFirst(Constants.CLIENT_ID);
    String tabId = session.getContext().getUri().getQueryParameters().getFirst(Constants.TAB_ID);
    String clientData = session.getContext().getUri().getQueryParameters().getFirst(Constants.CLIENT_DATA);
    SessionCodeChecks checks = checksForCode(null, code, null, clientId, tabId, clientData, REQUIRED_ACTION);
    if (!checks.verifyRequiredAction(AuthenticationSessionModel.Action.OAUTH_GRANT.name())) {
        return checks.getResponse();
    }
```

When `code` is `null`, `verifyRequiredAction(OAUTH_GRANT)` treats the request as a non-action request and returns true, so lines 1087 onward complete the consent login without checking the actual pending required action. The bundled consent templates at `themes/src/main/resources/theme/base/login/login-oauth-grant.ftl:51` and `theme/keycloak.v2/login/login-oauth-grant.ftl:51` also submit the hidden field as `name="code"` rather than `name="session_code"`.

A fresh official `quay.io/keycloak/keycloak:26.8.3` container (digest `sha256:d4b6ba7b426d96b94d4b47d631d6eaa435c86a4857785491522aec92c51bc222`, created 2026-12-15T15:54:07.035957354Z) was started on non-loopback `172.31.2.11:34480`. A user created with `requiredActions: ["CONFIGURE_TOTP"]` and zero OTP credentials authenticated with username and password, was shown the pending required action page, then POSTed to `login-actions/consent` with the same `tab_id`, client parameters, and auth-session cookie but no `session_code`:

```console
$ node audit/repro/keycloak-required-action-consent-bypass.mjs
image=quay.io/keycloak/keycloak@sha256:d4b6ba7b426d96b94d4b47d631d6eaa435c86a4857785491522aec92c51bc222 created=2026-12-15T15:54:07.035957354Z
keycloak listening=http://172.31.2.11:34480
setup: create realm=201
setup: create client=201
setup: create user requiredActions=['CONFIGURE_TOTP']=201
baseline: TOTP credentials before login=0
step1: GET authorization endpoint status=200
step2: POST username/password status=200 url=http://172.31.2.11:34480/realms/tla-cve133221-realm/login-actions/required-action?execution=CONFIGURE_TOTP&client_id=tla-victim-app&tab_id=iEKksth7b3c&client_data=eyJydSI6Imh0dHA6Ly8xNzIuMzEuMi4xMTozNDk5OS9jYWxsYmFjayIsInJ0IjoiY29kZSJ9
step3: pending required action page shown, execution=CONFIGURE_TOTP, inputs=["logout-sessions","totp","totpSecret","userLabel"]
step4: POST consent without session_code -> http://172.31.2.11:34480/realms/tla-cve133221-realm/login-actions/consent?execution=CONFIGURE_TOTP&client_id=tla-victim-app&tab_id=iEKksth7b3c&client_data=eyJydSI6Imh0dHA6Ly8xNzIuMzEuMi4xMTozNDk5OS9jYWxsYmFjayIsInJ0IjoiY29kZSJ9
step5: consent response status=302
step6: Location=http://172.31.2.11:34999/callback?session_state=4386z_BqyjzDccRz0qcvUDEr&iss=http%3A%2F%2F172.31.2.11%3A34480%2Frealms%2Ftla-cve133221-realm&code=d8f1856e-3de2-7614-c991-2d510ec59ee8.4386z_BqyjzDccRz0qcvUDEr.c76d30a7-7127-4cbf-9699-e8bce8c60d79
step7: authorization code exchange status=200
step8: access token issued for username=victim acr=1
step9: user requiredActions after bypass=["CONFIGURE_TOTP"] otp_credentials=0
RESULT: bypass confirmed
```

The token was exchanged successfully while the Admin API still reported `requiredActions: ["CONFIGURE_TOTP"]` and no OTP credentials. Exact-version OSV queries for `org.keycloak:keycloak-core`, `keycloak-services`, `keycloak-server-spi`, and `keycloak-quarkus-dist` at `26.8.3` returned `{}`; `GET /v1/vulns/CVE-2026-133221` returned `{"code":5,"message":"Vulnerability not found"}`. Upstream fix `keycloak/keycloak` commit `6989accbdb02abfc375e9634a94c34e9aebca68b` on `release/26.8` (PR `#55846`, issue `#55375`, 2026-12-16) is after the tag and not in the image.

CVSS 3.1 is **8.3** (`AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:N`). The attacker needs valid first-factor credentials for an account with a pending required action and the resulting auth-session cookie/tab parameters; no privileges beyond that valid login are required. The upstream issue carries a `severity/medium` label; scoring integrity high assumes the bypass defeats the intended login requirement. If the pending action is informational rather than a login gate, `I:L` gives **7.4**.

## The model

An authorization code and tokens must not be issued while a required action such as TOTP enrollment is still pending. The invariant: tokens are issued only after the required action has been completed.

```ts
let requiredActionPending = false;
let firstFactorAuthenticated = false;
let totpEnrolled = false;
let authCodeIssued = false;
let tokensIssued = false;

export function requireTotpEnrollment(): void {
  if (requiredActionPending) return;
  requiredActionPending = true;
}

export function authenticateWithPassword(): void {
  if (!requiredActionPending || firstFactorAuthenticated) return;
  firstFactorAuthenticated = true;
}

export function enrollTotp(): void {
  if (!firstFactorAuthenticated || totpEnrolled) return;
  totpEnrolled = true;
}

export function postConsentWithoutSessionCode(): void {
  if (!firstFactorAuthenticated || authCodeIssued) return;
  authCodeIssued = true;
}

export function exchangeCodeForTokens(): void {
  if (!authCodeIssued || tokensIssued) return;
  tokensIssued = true;
}

export function tokensRequireCompletedRequiredAction(): boolean {
  return !tokensIssued || totpEnrolled;
}
```

## What TLA-ts found

```text
Error: Invariant tokensRequireCompletedRequiredAction is violated.

State 1: <Initial predicate>
/\ requiredActionPending = FALSE
/\ firstFactorAuthenticated = FALSE
/\ totpEnrolled = FALSE
/\ authCodeIssued = FALSE
/\ tokensIssued = FALSE

State 2: <requireTotpEnrollment()>
/\ requiredActionPending = TRUE
/\ firstFactorAuthenticated = FALSE
/\ totpEnrolled = FALSE
/\ authCodeIssued = FALSE
/\ tokensIssued = FALSE

State 3: <authenticateWithPassword()>
/\ requiredActionPending = TRUE
/\ firstFactorAuthenticated = TRUE
/\ totpEnrolled = FALSE
/\ authCodeIssued = FALSE
/\ tokensIssued = FALSE

State 4: <postConsentWithoutSessionCode()>
/\ requiredActionPending = TRUE
/\ firstFactorAuthenticated = TRUE
/\ totpEnrolled = FALSE
/\ authCodeIssued = TRUE
/\ tokensIssued = FALSE

State 5: <exchangeCodeForTokens()>
/\ requiredActionPending = TRUE
/\ firstFactorAuthenticated = TRUE
/\ totpEnrolled = FALSE
/\ authCodeIssued = TRUE
/\ tokensIssued = TRUE
```

## The fix

Upstream submits `session_code` from the consent templates, accepts the legacy `code` field, and makes a non-action consent request continue to whatever required action is pending instead of granting consent:

```diff
--- a/services/src/main/java/org/keycloak/services/resources/LoginActionsService.java
+++ b/services/src/main/java/org/keycloak/services/resources/LoginActionsService.java
@@ -1076,6 +1076,13 @@ public Response processConsent() {
         MultivaluedMap<String, String> formData = request.getDecodedFormParameters();
         event.event(EventType.LOGIN);
         String code = formData.getFirst(SESSION_CODE);
+        if (code == null) {
+            // Support custom themes that still submit the legacy field
+            code = formData.getFirst(OAuth2Constants.CODE);
+            if (code != null) {
+                logger.debugf("Consent form submitted the legacy '%s' field. Use '%s' in the template.", OAuth2Constants.CODE, SESSION_CODE);
+            }
+        }
         String clientId = session.getContext().getUri().getQueryParameters().getFirst(Constants.CLIENT_ID);
         String tabId = session.getContext().getUri().getQueryParameters().getFirst(Constants.TAB_ID);
         String clientData = session.getContext().getUri().getQueryParameters().getFirst(Constants.CLIENT_DATA);
@@ -1088,6 +1095,12 @@ public Response processConsent() {

         initLoginEvent(authSession);

+        if (!checks.isActionRequest()) {
+            // Request without a session code is not a consent submission, the action matching the consent screen
+            // was not verified. Continue with whatever is pending instead of granting the consent.
+            return AuthenticationManager.nextActionAfterAuthentication(session, authSession, clientConnection, request, session.getContext().getUri(), event);
+        }
+
         UserModel user = authSession.getAuthenticatedUser();
         ClientModel client = authSession.getClient();

--- a/themes/src/main/resources/theme/base/login/login-oauth-grant.ftl
+++ b/themes/src/main/resources/theme/base/login/login-oauth-grant.ftl
@@ -47,7 +47,7 @@
             </#if>

             <form class="form-actions" action="${url.oauthAction}" method="POST">
-                <input type="hidden" name="code" value="${oauth.code}">
+                <input type="hidden" name="session_code" value="${oauth.code}">
                 <div class="${properties.kcFormGroupClass!}">
                     <div id="kc-form-options">
                         <div class="${properties.kcFormOptionsWrapperClass!}">
--- a/themes/src/main/resources/theme/keycloak.v2/login/login-oauth-grant.ftl
+++ b/themes/src/main/resources/theme/keycloak.v2/login/login-oauth-grant.ftl
@@ -48,7 +48,7 @@
             </#if>

             <form class="${properties.kcFormClass} ${properties.kcMarginTopClass!}" action="${url.oauthAction}" method="POST">
-                <input type="hidden" name="code" value="${oauth.code}">
+                <input type="hidden" name="session_code" value="${oauth.code}">
                 <@buttons.actionGroup horizontal=true>
                     <@buttons.button id="kc-login" name="accept" label="doYes"/>
                     <@buttons.button id="kc-cancel" name="cancel" label="doNo" type="secondary"/>
```
