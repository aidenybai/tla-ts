# Gitea 28.5.0 keeps organization OAuth2 apps and tokens alive after organization deletion

`gitea/gitea:28.5.0`, the latest release published 2026-12-17, deletes an organization without deleting its OAuth2 applications, grants, or authorization codes. The organization-owned OAuth2 app's client credentials and grant survive, so an access token issued before deletion keeps reading the authorizing user's API data and the refresh-token exchange keeps minting new access and refresh tokens after the organization is gone.

## The bug

In the `v28.5.0` tag, `services/org/org.go:30-55` deletes teams, memberships, secrets, runners, and the organization's user row, but never removes OAuth2 applications or grants:

```go
if err := db.DeleteBeans(ctx,
	&org_model.Team{OrgID: org.ID},
	&org_model.OrgUser{OrgID: org.ID},
	&org_model.TeamUser{OrgID: org.ID},
	&org_model.TeamUnit{OrgID: org.ID},
	&org_model.TeamInvite{OrgID: org.ID},
	&secret_model.Secret{OwnerID: org.ID},
	...
); err != nil {
	return fmt.Errorf("DeleteBeans: %w", err)
}
if _, err := db.GetEngine(ctx).ID(org.ID).Delete(new(user_model.User)); err != nil {
	return fmt.Errorf("Delete: %w", err)
}
```

`models/auth/oauth2.go:685-701` only removes grants whose `user_id` is the deleted user ID and applications owned by that UID. Grants issued to an organization-owned app carry the authorizing user's ID, not the organization's, so the app and its grants are left behind.

A fresh official `gitea/gitea:28.5.0` image was run on non-loopback `172.31.2.11:33242`. Organization `defunctorg` owned OAuth2 app `verify-org-app`; user `alice` authorized it and received an access and refresh token that returned alice's account before deletion. Deleting the organization returned 204 and the organization lookup returned 404, yet the previously issued access token still returned 200 for alice and the refresh flow returned 200 with new tokens:

```console
$ node audit/repro/gitea-org-deletion-oauth2-survives.mjs
gitea=28.5.0 listening=http://172.31.2.11:33242
org=defunctorg oauth_app=verify-org-app client_id=a90c3ce5-9611-469b-ba22-e497f89df4af
authorized_user=alice token_before_delete_status=200
delete_org_status=204 org_lookup_after_delete_status=404
access_token_after_delete_status=200 user_login=alice
refresh_after_delete_status=200 issued_new_access_token=true issued_new_refresh_token=true
```

Upstream PR `go-gitea/gitea#40807` merged 2026-12-16, after the `v28.5.0` tag commit `0a4415df2f`. The release does not contain the fix, and no public advisory was found at test time. The upstream PR also fixes no-reply email attribution and OAuth2 account activation paths; only the organization-deletion cleanup was live-proved here.

CVSS 3.1 is **6.8** (`AV:N/AC:H/PR:L/UI:N/S:U/C:H/I:H/A:N`). The attacker must already hold an access or refresh token issued by the deleted organization's app. The defect is failed revocation cleanup: access continues as the authorizing user and refresh continues until the orphaned app is manually removed or signing keys rotate, which raises the complexity score (`AC:H`).

## The model

Deleting an organization must revoke its OAuth2 applications and grants so their issued tokens stop being accepted. The invariant: accepting a token or refreshing after deletion requires that tokens were revoked.

```ts
let orgExists = false;
let oauthAppExists = false;
let grantExists = false;
let tokensIssued = false;
let orgDeleted = false;
let postDeleteTokenAccepted = false;
let postDeleteRefreshAccepted = false;
let tokensRevoked = false;

export function createOrg(): void {
  if (orgExists) return;
  orgExists = true;
}

export function registerOrgOAuthApp(): void {
  if (!orgExists || oauthAppExists) return;
  oauthAppExists = true;
}

export function authorizeGrant(): void {
  if (!oauthAppExists || grantExists) return;
  grantExists = true;
}

export function issueAccessAndRefreshTokens(): void {
  if (!grantExists || tokensIssued) return;
  tokensIssued = true;
}

export function deleteOrgWithoutRevokingApp(): void {
  if (!tokensIssued || orgDeleted) return;
  orgDeleted = true;
}

export function acceptIssuedAccessToken(): void {
  if (!orgDeleted || postDeleteTokenAccepted) return;
  postDeleteTokenAccepted = true;
}

export function exchangeRefreshToken(): void {
  if (!postDeleteTokenAccepted || postDeleteRefreshAccepted) return;
  postDeleteRefreshAccepted = true;
}

export function deletedOrgTokensRejected(): boolean {
  return !(postDeleteTokenAccepted || postDeleteRefreshAccepted) || tokensRevoked;
}
```

## What TLA-ts found

```text
Error: Invariant deletedOrgTokensRejected is violated.

State 1: <Initial predicate>
/\ orgExists = FALSE
/\ oauthAppExists = FALSE
/\ grantExists = FALSE
/\ tokensIssued = FALSE
/\ orgDeleted = FALSE
/\ postDeleteTokenAccepted = FALSE
/\ postDeleteRefreshAccepted = FALSE
/\ tokensRevoked = FALSE

State 2: <createOrg()>
/\ orgExists = TRUE
/\ oauthAppExists = FALSE
/\ grantExists = FALSE
/\ tokensIssued = FALSE
/\ orgDeleted = FALSE
/\ postDeleteTokenAccepted = FALSE
/\ postDeleteRefreshAccepted = FALSE
/\ tokensRevoked = FALSE

State 3: <registerOrgOAuthApp()>
/\ orgExists = TRUE
/\ oauthAppExists = TRUE
/\ grantExists = FALSE
/\ tokensIssued = FALSE
/\ orgDeleted = FALSE
/\ postDeleteTokenAccepted = FALSE
/\ postDeleteRefreshAccepted = FALSE
/\ tokensRevoked = FALSE

State 4: <authorizeGrant()>
/\ orgExists = TRUE
/\ oauthAppExists = TRUE
/\ grantExists = TRUE
/\ tokensIssued = FALSE
/\ orgDeleted = FALSE
/\ postDeleteTokenAccepted = FALSE
/\ postDeleteRefreshAccepted = FALSE
/\ tokensRevoked = FALSE

State 5: <issueAccessAndRefreshTokens()>
/\ orgExists = TRUE
/\ oauthAppExists = TRUE
/\ grantExists = TRUE
/\ tokensIssued = TRUE
/\ orgDeleted = FALSE
/\ postDeleteTokenAccepted = FALSE
/\ postDeleteRefreshAccepted = FALSE
/\ tokensRevoked = FALSE

State 6: <deleteOrgWithoutRevokingApp()>
/\ orgExists = TRUE
/\ oauthAppExists = TRUE
/\ grantExists = TRUE
/\ tokensIssued = TRUE
/\ orgDeleted = TRUE
/\ postDeleteTokenAccepted = FALSE
/\ postDeleteRefreshAccepted = FALSE
/\ tokensRevoked = FALSE

State 7: <acceptIssuedAccessToken()>
/\ orgExists = TRUE
/\ oauthAppExists = TRUE
/\ grantExists = TRUE
/\ tokensIssued = TRUE
/\ orgDeleted = TRUE
/\ postDeleteTokenAccepted = TRUE
/\ postDeleteRefreshAccepted = FALSE
/\ tokensRevoked = FALSE
```

## The fix

Call `DeleteOAuth2RelictsByUserID` during organization deletion, and delete grants and authorization codes attached to applications owned by the user being removed:

```diff
--- a/services/org/org.go
+++ b/services/org/org.go
@@ -10,6 +10,7 @@ import (
 	actions_model "gitea.dev/models/actions"
 	activities_model "gitea.dev/models/activities"
 	audit_model "gitea.dev/models/audit"
+	auth_model "gitea.dev/models/auth"
 	"gitea.dev/models/db"
 	org_model "gitea.dev/models/organization"
 	packages_model "gitea.dev/models/packages"
@@ -50,5 +51,9 @@ func deleteOrganization(ctx context.Context, org *org_model.Organization) error
 		return err
 	}
+	if err := auth_model.DeleteOAuth2RelictsByUserID(ctx, org.ID); err != nil {
+		return err
+	}
+
 	if _, err := db.GetEngine(ctx).ID(org.ID).Delete(new(user_model.User)); err != nil {
 		return fmt.Errorf("Delete: %w", err)
 	}
--- a/models/auth/oauth2.go
+++ b/models/auth/oauth2.go
@@ -376,6 +376,21 @@ func deleteOAuth2Application(ctx context.Context, id, userid int64) error {
 	} else if deleted == 0 {
 		return ErrOAuthApplicationNotFound{ID: id}
 	}
-	return deleteOAuth2Authorizations(ctx, builder.Eq{"application_id": id})
+	codes := make([]*OAuth2AuthorizationCode, 0)
+	// delete correlating auth codes
+	if err := sess.Join("INNER", "oauth2_grant",
+		"oauth2_authorization_code.grant_id = oauth2_grant.id AND oauth2_grant.application_id = ?", id).Find(&codes); err != nil {
+		return err
+	}
+	codeIDs := make([]int64, 0, len(codes))
+	for _, grant := range codes {
+		codeIDs = append(codeIDs, grant.ID)
+	}
+
+	if _, err := sess.In("id", codeIDs).Delete(new(OAuth2AuthorizationCode)); err != nil {
+		return err
+	}
+
+	return db.DeleteBeans(ctx, &OAuth2DeviceAuthorization{ApplicationID: id}, &OAuth2Grant{ApplicationID: id})
 }
 // DeleteOAuth2Application deletes the application with the given id and the grants and auth codes related to it. It checks if the userid was the creator of the app.
@@ -682,19 +697,23 @@ func GetActiveOAuth2SourceByAuthName(ctx context.Context, name string) (*Source,
 }
 func DeleteOAuth2RelictsByUserID(ctx context.Context, userID int64) error {
+	// access tokens are validated against the grant alone, so the grants given to the user's applications are deleted too
 	cond := builder.Eq{"user_id": userID}.Or(builder.In("application_id", builder.Select("id").From("oauth2_application").Where(builder.Eq{"uid": userID})))
-	if err := deleteOAuth2Authorizations(ctx, cond); err != nil { // access tokens are validated against the grant alone
+
+	if _, err := db.GetEngine(ctx).In("grant_id", builder.Select("id").From("oauth2_grant").Where(cond)).
+		Delete(&OAuth2AuthorizationCode{}); err != nil {
 		return err
 	}
-	return db.DeleteBeans(ctx, &OAuth2Application{UID: userID})
-}
-func deleteOAuth2Authorizations(ctx context.Context, cond builder.Cond) error {
-	sess := db.GetEngine(ctx)
-	if _, err := sess.In("grant_id", builder.Select("id").From("oauth2_grant").Where(cond)).Delete(&OAuth2AuthorizationCode{}); err != nil {
+	if _, err := db.GetEngine(ctx).Where(cond).Delete(&OAuth2DeviceAuthorization{}); err != nil {
 		return err
 	}
-	if _, err := sess.Where(cond).Delete(&OAuth2DeviceAuthorization{}); err != nil {
+
+	if _, err := db.GetEngine(ctx).Where(cond).Delete(&OAuth2Grant{}); err != nil {
 		return err
 	}
-	_, err := sess.Where(cond).Delete(&OAuth2Grant{})
-	return err
+
+	if err := db.DeleteBeans(ctx, &OAuth2Application{UID: userID}); err != nil {
+		return fmt.Errorf("DeleteBeans: %w", err)
+	}
+
+	return nil
 }
```
