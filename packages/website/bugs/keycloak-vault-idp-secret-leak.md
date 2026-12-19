# Keycloak 26.8.3 lets a delegated identity-provider manager exfiltrate a realm vault-backed client secret

`quay.io/keycloak/keycloak:26.8.3`, released 2026-12-15, allows a realm administrator with only the `manage-identity-providers` role to create or update an OAuth2 identity provider whose `clientSecret` is a vault expression such as `${vault.victim_secret}`. When a login uses that identity provider, Keycloak resolves the realm-scoped vault secret and sends it as `client_secret` to the attacker's token endpoint. The attacker cannot read the victim confidential client through the Admin API (`403`), but still obtains its secret. This is a follow-up to the DCR route fixed in `CVE-2026-117688` / PR `#54463`; no advisory was indexed for the IdP-configuration route at test time.

## The bug

In the `26.8.3` tag, `IdentityProvidersResource.create` at `services/src/main/java/org/keycloak/services/resources/admin/IdentityProvidersResource.java:279-288` requires only `manage-identity-providers` and converts the representation without checking whether a non-`manage-realm` caller supplied a vault expression:

```java
public Response create(@Parameter(description = "JSON body") IdentityProviderRepresentation representation) {
    this.auth.realm().requireManageIdentityProviders();

    ReservedCharValidator.validateNoSpace(representation.getAlias());

    // organization-related information should not be processed by non-organization API
    Organizations.stripOrganizationId(representation);

    try {
        IdentityProviderModel identityProvider = RepresentationToModel.toModel(realm, representation, session);
```

`IdentityProviderResource.update` at `IdentityProviderResource.java:173-225` has the same gap: it requires only `manage-identity-providers` and calls `RepresentationToModel.toModel(realm, providerRep, session)` at line 225. Vault keys are shared across all components of a realm, so the IdP's `clientSecret` resolves a secret stored for another component, such as a confidential client. Nothing restricts where the resolved secret is sent; the OAuth2 IdP's `tokenUrl` can point to an attacker server.

A fresh official `quay.io/keycloak/keycloak:26.8.3` container (digest `sha256:d4b6ba7b426d96b94d4b47d631d6eaa435c86a4857785491522aec92c51bc222`, created 2026-12-15T15:54:07.035957354Z) was started on non-loopback `172.31.2.11:34482` with the file vault provider mounted read-only and holding `victim_secret`. A confidential client `victim-client` used secret `${vault.victim_secret}`, while delegated user `idp-manager` had only `realm-management/manage-identity-providers`. A login through the attacker-created IdP caused Keycloak's broker token exchange to send the victim client's vault secret to the listener on `172.31.2.11:34501`:

```console
$ node audit/repro/keycloak-vault-idp-secret-leak.mjs
image=quay.io/keycloak/keycloak@sha256:d4b6ba7b426d96b94d4b47d631d6eaa435c86a4857785491522aec92c51bc222 created=2026-12-15T15:54:07.035957354Z
keycloak listening=http://172.31.2.11:34482 attacker_listener=http://172.31.2.11:34501
setup: create realm=201
setup: create victim confidential client with vault-backed secret=201
setup: create browser client=201
setup: delegated attacker user has only realm-management/manage-identity-providers role=204
baseline: attacker GET victim client via Admin API status=403
attack step1: attacker creates IdP with clientSecret=${vault.victim_secret} status=201
attack step2: login page status=200 social link found=true
attack step3: broker login response status=502 final_url=http://172.31.2.11:34482/realms/vaultpoc/broker/attacker-idp/endpoint?code=attacker-code&state=wy3j7SV1Wv0ybNht7m-vjBnAn4-dPqZ9h8vFT8GqPSA.RIpuvWG5hts.ZmX74BqXT
attack step4: attacker token endpoint received 1 request(s)
captured token request body=code=attacker-code&grant_type=authorization_code&redirect_uri=http%3A%2F%2F172.31.2.11%3A34482%2Frealms%2Fvaultpoc%2Fbroker%2Fattacker-idp%2Fendpoint&client_secret=TLA_VERIFY_VAULT_SECRET_2b7f9d&client_id=attacker-client
captured Authorization header=
captured client_secret=TLA_VERIFY_VAULT_SECRET_2b7f9d
RESULT: victim vault secret exfiltrated=true
```

Exact-version OSV queries for `org.keycloak:keycloak-core`, `keycloak-services`, `keycloak-server-spi`, and `keycloak-quarkus-dist` at `26.8.3` returned `{}`, and `GET /v1/vulns/CVE-2026-117688` returned `{"code":5,"message":"Vulnerability not found"}`. Upstream fix `keycloak/keycloak` commit `87e9c798b67c96204cc917c8dbef3bc9825dce88` on `release/26.8` (PR `#55102`, issue `#54979`, 2026-12-16) adds `requireManageRealmForVaultExpressions` to create and update, rejecting new or changed vault expressions from callers without `manage-realm`; it is after the tag and not in the image.

CVSS 3.1 is **6.5** (`AV:N/AC:L/PR:H/UI:N/S:C/C:H/I:L/A:N`). Preconditions: a vault provider is configured and another component stores a `${vault.<key>}` secret; the attacker has delegated `manage-identity-providers` and lacks `manage-realm` and client read access. Scope changes from IdP-configuration permission to disclosure of another component's secret. Integrity is scored low because the stolen secret's practical use depends on the victim client's configuration; if that client is non-privileged, confidentiality-only `CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:C/C:H/I:N/A:N` = **5.7** is more accurate.

## The model

A delegated identity-provider manager must not be able to exfiltrate a vault-backed client secret without read access to that client or full realm management. The invariant: exfiltration requires either client read access or `manage-realm`.

```ts
let victimClientHasVaultSecret = false;
let attackerHasManageIdentityProviders = false;
let attackerCanReadVictimClient = false;
let attackerCanManageRealm = false;
let attackerIdpReferencesVaultKey = false;
let loginRoutedToAttackerIdp = false;
let tokenExchangeSentToAttacker = false;
let victimSecretExfiltrated = false;

export function createVictimClientWithVaultSecret(): void {
  if (victimClientHasVaultSecret) return;
  victimClientHasVaultSecret = true;
}

export function grantAttackerManageIdentityProviders(): void {
  if (!victimClientHasVaultSecret || attackerHasManageIdentityProviders) return;
  attackerHasManageIdentityProviders = true;
}

export function attackerCreatesIdpWithVaultExpression(): void {
  if (!attackerHasManageIdentityProviders || attackerIdpReferencesVaultKey) return;
  attackerIdpReferencesVaultKey = true;
}

export function startLoginThroughAttackerIdp(): void {
  if (!attackerIdpReferencesVaultKey || loginRoutedToAttackerIdp) return;
  loginRoutedToAttackerIdp = true;
}

export function sendBrokerTokenExchange(): void {
  if (!loginRoutedToAttackerIdp || tokenExchangeSentToAttacker) return;
  tokenExchangeSentToAttacker = true;
  victimSecretExfiltrated = attackerIdpReferencesVaultKey && !attackerCanReadVictimClient;
}

export function delegatedIdpManagerCannotExfiltrateClientSecret(): boolean {
  return !victimSecretExfiltrated || attackerCanReadVictimClient || attackerCanManageRealm;
}
```

## What TLA-ts found

```text
Error: Invariant delegatedIdpManagerCannotExfiltrateClientSecret is violated.

State 1: <Initial predicate>
/\ victimClientHasVaultSecret = FALSE
/\ attackerHasManageIdentityProviders = FALSE
/\ attackerCanReadVictimClient = FALSE
/\ attackerCanManageRealm = FALSE
/\ attackerIdpReferencesVaultKey = FALSE
/\ loginRoutedToAttackerIdp = FALSE
/\ tokenExchangeSentToAttacker = FALSE
/\ victimSecretExfiltrated = FALSE

State 2: <createVictimClientWithVaultSecret()>
/\ victimClientHasVaultSecret = TRUE
/\ attackerHasManageIdentityProviders = FALSE
/\ attackerCanReadVictimClient = FALSE
/\ attackerCanManageRealm = FALSE
/\ attackerIdpReferencesVaultKey = FALSE
/\ loginRoutedToAttackerIdp = FALSE
/\ tokenExchangeSentToAttacker = FALSE
/\ victimSecretExfiltrated = FALSE

State 3: <grantAttackerManageIdentityProviders()>
/\ victimClientHasVaultSecret = TRUE
/\ attackerHasManageIdentityProviders = TRUE
/\ attackerCanReadVictimClient = FALSE
/\ attackerCanManageRealm = FALSE
/\ attackerIdpReferencesVaultKey = FALSE
/\ loginRoutedToAttackerIdp = FALSE
/\ tokenExchangeSentToAttacker = FALSE
/\ victimSecretExfiltrated = FALSE

State 4: <attackerCreatesIdpWithVaultExpression()>
/\ victimClientHasVaultSecret = TRUE
/\ attackerHasManageIdentityProviders = TRUE
/\ attackerCanReadVictimClient = FALSE
/\ attackerCanManageRealm = FALSE
/\ attackerIdpReferencesVaultKey = TRUE
/\ loginRoutedToAttackerIdp = FALSE
/\ tokenExchangeSentToAttacker = FALSE
/\ victimSecretExfiltrated = FALSE

State 5: <startLoginThroughAttackerIdp()>
/\ victimClientHasVaultSecret = TRUE
/\ attackerHasManageIdentityProviders = TRUE
/\ attackerCanReadVictimClient = FALSE
/\ attackerCanManageRealm = FALSE
/\ attackerIdpReferencesVaultKey = TRUE
/\ loginRoutedToAttackerIdp = TRUE
/\ tokenExchangeSentToAttacker = FALSE
/\ victimSecretExfiltrated = FALSE

State 6: <sendBrokerTokenExchange()>
/\ victimClientHasVaultSecret = TRUE
/\ attackerHasManageIdentityProviders = TRUE
/\ attackerCanReadVictimClient = FALSE
/\ attackerCanManageRealm = FALSE
/\ attackerIdpReferencesVaultKey = TRUE
/\ loginRoutedToAttackerIdp = TRUE
/\ tokenExchangeSentToAttacker = TRUE
/\ victimSecretExfiltrated = TRUE
```

## The fix

Upstream requires `manage-realm` to set a new or changed vault expression in an identity provider, and blocks non-`manage-realm` callers from changing the destination or authentication settings of a vault-backed client secret:

```diff
--- a/services/src/main/java/org/keycloak/services/resources/admin/IdentityProviderResource.java
+++ b/services/src/main/java/org/keycloak/services/resources/admin/IdentityProviderResource.java
@@ -19,6 +19,7 @@
 import java.util.Map;
 import java.util.Objects;
 import java.util.function.Function;
+import java.util.regex.Pattern;
 import java.util.stream.Collectors;
 import java.util.stream.Stream;

@@ -90,6 +91,7 @@ public class IdentityProviderResource {

     protected static final Logger logger = Logger.getLogger(IdentityProviderResource.class);

+    private static final Pattern VAULT_EXPRESSION = Pattern.compile("^\\$\\{vault\\.(.+?)}$");
     private final AdminPermissionEvaluator auth;
     private final RealmModel realm;
     private final KeycloakSession session;
@@ -238,6 +240,17 @@ private void updateIdpFromRep(IdentityProviderRepresentation providerRep, RealmM
             }
         }

+        requireManageRealmForVaultExpressions(auth, providerRep.getConfig(), identityProviderModel.getConfig());
+
+        String clientSecret = updated.getConfig() == null ? null : updated.getConfig().get("clientSecret");
+        if (!auth.hasOneAdminRole(AdminRoles.MANAGE_REALM)
+                && clientSecret != null && VAULT_EXPRESSION.matcher(clientSecret).matches()
+                && !updated.canReuseMaskedClientSecret(identityProviderModel)) {
+            throw ErrorResponse.error("Only users with '" + AdminRoles.MANAGE_REALM
+                            + "' role can change the destination or authentication settings of a vault-backed client secret.",
+                    Response.Status.FORBIDDEN);
+        }
+
         if (!auth.hasOneAdminRole(AdminRoles.MANAGE_REALM)) {
             if (updated.isAllowAdminRoleMapping() != identityProviderModel.isAllowAdminRoleMapping()) {
                 throw ErrorResponse.error("Only users with '" + AdminRoles.MANAGE_REALM
@@ -251,6 +264,31 @@ private void updateIdpFromRep(IdentityProviderRepresentation providerRep, RealmM
         providerRep.setHideOnLogin(updated.isHideOnLogin());
     }

+    /**
+     * Vault keys are shared by every component of a realm, so a vault expression in an identity provider configuration
+     * can resolve a secret that belongs to another component (for example a client). Only administrators with
+     * {@code manage-realm} may set a new or changed vault expression.
+     *
+     * @param newConfig      the submitted configuration
+     * @param existingConfig the stored configuration, or {@code null} when the identity provider is being created
+     */
+    static void requireManageRealmForVaultExpressions(AdminPermissionEvaluator auth, Map<String, String> newConfig,
+            Map<String, String> existingConfig) {
+        if (newConfig == null || auth.hasOneAdminRole(AdminRoles.MANAGE_REALM)) {
+            return;
+        }
+
+        for (Map.Entry<String, String> entry : newConfig.entrySet()) {
+            String value = entry.getValue();
+            if (value != null && VAULT_EXPRESSION.matcher(value).matches()
+                    && (existingConfig == null || !Objects.equals(value, existingConfig.get(entry.getKey())))) {
+                throw ErrorResponse.error("Only users with '" + AdminRoles.MANAGE_REALM
+                        + "' role can set vault expressions in the identity provider configuration.",
+                        Response.Status.FORBIDDEN);
+            }
+        }
+    }
+
     private IdentityProviderFactory<?> getIdentityProviderFactory() {
         String providerId = identityProviderModel.getProviderId();
         return Stream.concat(session.getKeycloakSessionFactory().getProviderFactoriesStream(IdentityProvider.class),
--- a/services/src/main/java/org/keycloak/services/resources/admin/IdentityProvidersResource.java
+++ b/services/src/main/java/org/keycloak/services/resources/admin/IdentityProvidersResource.java
@@ -285,6 +285,7 @@ public Response create(@Parameter(description = "JSON body") IdentityProviderRep
         Organizations.stripOrganizationId(representation);

         try {
+            IdentityProviderResource.requireManageRealmForVaultExpressions(auth, representation.getConfig(), null);
             IdentityProviderModel identityProvider = RepresentationToModel.toModel(realm, representation, session);
             if (!auth.hasOneAdminRole(AdminRoles.MANAGE_REALM) && identityProvider.isAllowAdminRoleMapping()) {
                 throw ErrorResponse.error("Only users with '" + AdminRoles.MANAGE_REALM
```
