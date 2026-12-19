# Better Auth 1.7.31 lets a user:create role claim a reserved adminUserIds identity and inherit admin permissions

`better-auth@1.7.31` (latest npm release, published 2026-12-18) lets a signed-in account whose custom role has only `user:create` pass an arbitrary `id` in `data` to `/api/auth/admin/create-user`. If `adminUserIds` contains that ID before a user row exists for it, `hasPermission` treats the newly created account as a full admin. Upstream merged a field-authority fix in commit `6f67584f12db3a8fd72a14f2975774a1e98d1595` (PR #13197, 2026-12-09) and then reverted it from `main` in release rollback commit `bb3d38dab8f410c79332b97eafdff7a344d3321f` (PR #13387, 2026-12-15), so the latest release remains affected.

## The bug

In the installed `better-auth@1.7.31`, `dist/plugins/admin/routes.mjs:135-215` `createUser` checks `user:create` at lines 156-163 and checks role and ban fields later, but spreads `userData` from `ctx.body.data` into `internalAdapter.createUser` at lines 199-204 without checking `id`, `emailVerified`, or other caller-supplied fields:

```js
const { role: dataRole, ...userData } = ctx.body.data ?? {};
const requestedRole = ctx.body.role ?? dataRole;
...
await ctx.context.internalAdapter.createUser({
  ...userData,
  email,
  name: ctx.body.name,
  role: requestedRole !== void 0 ? parseRoles(requestedRole) : opts?.defaultRole ?? "user"
}, { method: "admin" });
```

`dist/plugins/admin/has-permission.mjs:3-5` grants every permission to any user ID listed in `opts.adminUserIds`:

```js
const hasPermission = (input) => {
  if (input.userId && input.options?.adminUserIds?.includes(input.userId)) return true;
```

`adminUserIds` pre-authorizes admin identities, for example bootstrap or pre-provisioned accounts whose IDs are configured before the first sign-in creates the database row. When such an ID is still unclaimed, a restricted creator granted only `user:create` can create that account itself and immediately receive full admin permission.

A fresh `better-auth@1.7.31` install was served on non-loopback `172.31.2.11:33223` with a `creator` role defined as `defaultAc.newRole({ user: ["create"] })` and `adminUserIds: ["reserved-admin-id"]`. The creator got HTTP 403 from `admin/list-users`, created the reserved-ID account with `admin/create-user`, signed in as the new account, and then got HTTP 200 from `admin/list-users`:

```console
$ BETTER_AUTH_NODE_MODULES=…/node_modules node audit/repro/better-auth-admin-field-authority.mjs
better-auth=1.7.31 listening=http://172.31.2.11:33223
=== 1. sign up low-privileged creator (role has only user:create) ===
sign-up [HTTP 200] {"token":"BgJK9BnOEd4SUZmxHPYkaMaHtw2zmniS","user":{"name":"Creator","email":"creator@example.com","emailVerified":false,"createdAt":"2026-12-18T20:56:05.239Z","updatedAt":"2026-12-18T20:56:05.239Z","role":"creator","banned":false,"id":"wSRrp8sMZzOOkBbz9EKDNx1EPTacum4Q"}}
sign-in [HTTP 200] {"redirect":false,"token":"F7ajR8e9Cj5HIfagan8npQhJiICT7X7E","user":{"name":"Creator","email":"creator@example.com","emailVerified":false,"createdAt":"2026-12-18T20:56:05.239Z","updatedAt":"2026-12-18T20:56:05.239Z","role":"creator","banned":false,"id":"wSRrp8sMZzOOkBbz9EKDNx1EPTacum4Q"}}
=== 2. creator cannot list users (baseline) ===
list-users [HTTP 403] {"message":"You are not allowed to list users","code":"YOU_ARE_NOT_ALLOWED_TO_LIST_USERS"}
=== 3. creator calls admin/create-user with reserved adminUserIds id ===
create-user [HTTP 200] {"user":{"name":"Pwned","email":"pwned@example.com","emailVerified":true,"createdAt":"2026-12-18T20:56:05.497Z","updatedAt":"2026-12-18T20:56:05.497Z","role":"user","banned":false,"id":"reserved-admin-id"}}
=== 4. new account signs in ===
sign-in [HTTP 200] {"redirect":false,"token":"2AiCvvAuffWQjpLVwfscDwyy42GoM2eV","user":{"name":"Pwned","email":"pwned@example.com","emailVerified":true,"createdAt":"2026-12-18T20:56:05.497Z","updatedAt":"2026-12-18T20:56:05.497Z","role":"user","banned":false,"id":"reserved-admin-id"}}
=== 5. new account inherits full admin via adminUserIds ===
list-users [HTTP 200] {"users":[{"name":"Creator","email":"creator@example.com","emailVerified":false,"createdAt":"2026-12-18T20:56:05.239Z","updatedAt":"2026-12-18T20:56:05.239Z","role":"creator","banned":false,"id":"wSRrp8sMZzOOkBbz9EKDNx1EPTacum4Q"},{"name":"Pwned","email":"pwned@example.com","emailVerified":true,"createdAt":"2026-12-18T20:56:05.497Z","updatedAt":"2026-12-18T20:56:05.497Z","role":"user","banned":false,"id":"reserved-admin-id"}],"total":2}
```

An exact-version OSV query for `better-auth@1.7.31` returned `{}`. The package-wide OSV query returns 26 advisories, all fixed at or before `1.7.7`; none describes admin field authority. PR #13197 added `packages/better-auth/src/plugins/admin/field-authority.ts` and unified the create-user and update-user field matrix, including the `adminUserIds` check. PR #13387 reverted all changes merged after `v1.7.30` except a kept list because too many broad post-release changes were unsuitable for a patch release, saying valid changes would be tracked separately before revisiting them. The fix is absent from `better-auth@1.7.31` and from `main` on 2026-12-19; the `field-authority.ts` raw URL returns HTTP 404 on `main`.

Preconditions: the admin plugin is enabled, a non-admin custom role is granted `user:create` (the same applies to `user:update` for update-side fields), and `adminUserIds` contains an ID that does not yet have a user row. Under that configuration the honest CVSS 3.1 score is **8.8** (`AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H`); if the reserved-ID configuration is treated as attack complexity it is **7.5** with `AC:H`. The demonstrated escalation needs that configuration and an existing signed-in creator account. PR #13197 also guarded plugin-owned fields such as `twoFactorEnabled` on update and `emailVerified` on create, but those variants were not separately live-proved here.

## The model

An account created by a role holding only `user:create` must not inherit admin permission through `adminUserIds`. The invariant: no account created without `set-role` becomes an admin.

```ts
let creatorRoleHasCreatePermission = false;
let reservedAdminIdIsUnclaimed = false;
let creatorSignedIn = false;
let createdAccountWithReservedId = false;
let inheritedAdminPermission = false;

export function configureCreateOnlyRole(): void {
  if (creatorRoleHasCreatePermission) return;
  creatorRoleHasCreatePermission = true;
}

export function configureReservedAdminId(): void {
  if (!creatorRoleHasCreatePermission || reservedAdminIdIsUnclaimed) return;
  reservedAdminIdIsUnclaimed = true;
}

export function signInCreator(): void {
  if (!creatorRoleHasCreatePermission || creatorSignedIn) return;
  creatorSignedIn = true;
}

export function createUserWithReservedId(): void {
  if (!creatorSignedIn || !reservedAdminIdIsUnclaimed || createdAccountWithReservedId) return;
  createdAccountWithReservedId = true;
}

export function checkAdminUserIdsMembership(): void {
  if (!createdAccountWithReservedId || inheritedAdminPermission) return;
  inheritedAdminPermission = true;
}

export function createOnlyCallerCannotGrantAdminPermission(): boolean {
  return !inheritedAdminPermission;
}
```

## What TLA-ts found

```text
Error: Invariant createOnlyCallerCannotGrantAdminPermission is violated.

State 1: <Initial predicate>
/\ creatorRoleHasCreatePermission = FALSE
/\ reservedAdminIdIsUnclaimed = FALSE
/\ creatorSignedIn = FALSE
/\ createdAccountWithReservedId = FALSE
/\ inheritedAdminPermission = FALSE

State 2: <configureCreateOnlyRole>
/\ creatorRoleHasCreatePermission = TRUE
/\ reservedAdminIdIsUnclaimed = FALSE
/\ creatorSignedIn = FALSE
/\ createdAccountWithReservedId = FALSE
/\ inheritedAdminPermission = FALSE

State 3: <configureReservedAdminId>
/\ creatorRoleHasCreatePermission = TRUE
/\ reservedAdminIdIsUnclaimed = TRUE
/\ creatorSignedIn = FALSE
/\ createdAccountWithReservedId = FALSE
/\ inheritedAdminPermission = FALSE

State 4: <signInCreator>
/\ creatorRoleHasCreatePermission = TRUE
/\ reservedAdminIdIsUnclaimed = TRUE
/\ creatorSignedIn = TRUE
/\ createdAccountWithReservedId = FALSE
/\ inheritedAdminPermission = FALSE

State 5: <createUserWithReservedId>
/\ creatorRoleHasCreatePermission = TRUE
/\ reservedAdminIdIsUnclaimed = TRUE
/\ creatorSignedIn = TRUE
/\ createdAccountWithReservedId = TRUE
/\ inheritedAdminPermission = FALSE

State 6: <checkAdminUserIdsMembership>
/\ creatorRoleHasCreatePermission = TRUE
/\ reservedAdminIdIsUnclaimed = TRUE
/\ creatorSignedIn = TRUE
/\ createdAccountWithReservedId = TRUE
/\ inheritedAdminPermission = TRUE
```

## The fix

PR #13197 centralizes field authority and rejects a session caller's `id` that appears in `adminUserIds`. The minimal guard that blocks the demonstrated escalation is:

```diff
diff --git a/packages/better-auth/src/plugins/admin/error-codes.ts b/packages/better-auth/src/plugins/admin/error-codes.ts
index 0dc27f4..24c44ca 100644
--- a/packages/better-auth/src/plugins/admin/error-codes.ts
+++ b/packages/better-auth/src/plugins/admin/error-codes.ts
@@ -36,4 +36,6 @@ export const ADMIN_ERROR_CODES = defineErrorCodes({
 	PASSWORD_CANNOT_BE_UPDATED_VIA_UPDATE_USER:
 		"Password cannot be updated through update-user. Use the set-user-password endpoint instead",
 	USER_ID_CANNOT_BE_UPDATED: "User id cannot be updated",
+	YOU_ARE_NOT_ALLOWED_TO_USE_AN_ADMIN_USER_ID:
+		"You are not allowed to create a user with an admin user id",
 });
diff --git a/packages/better-auth/src/plugins/admin/routes.ts b/packages/better-auth/src/plugins/admin/routes.ts
index cedfed7..1a1926b 100644
--- a/packages/better-auth/src/plugins/admin/routes.ts
+++ b/packages/better-auth/src/plugins/admin/routes.ts
@@ -367,6 +367,17 @@ export const createUser = <O extends AdminOptions>(opts: O) =>
 			const { role: dataRole, ...userData } = ctx.body.data ?? {};
 			const requestedRole = ctx.body.role ?? dataRole;

+			if (
+				session &&
+				userData.id !== undefined &&
+				opts.adminUserIds?.some((id) => String(id) === String(userData.id))
+			) {
+				throw APIError.from(
+					"FORBIDDEN",
+					ADMIN_ERROR_CODES.YOU_ARE_NOT_ALLOWED_TO_USE_AN_ADMIN_USER_ID,
+				);
+			}
+
 			if (requestedRole !== undefined) {
 				if (session) {
 					const canSetRole = hasPermission({
```
