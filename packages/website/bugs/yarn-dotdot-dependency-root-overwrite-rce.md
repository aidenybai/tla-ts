# Yarn 4.19.0 accepts `..` dependency names, letting a malicious package overwrite project files and execute a plugin

`@yarnpkg/cli@4.19.0` is the latest Yarn release on npm. Yarn's package identifier parser accepts `.` and `..` as package names, and the `node-modules` linker joins dependency names directly under `node_modules`. A malicious dependency named `..` is therefore installed at `node_modules/..`, the project root, and can overwrite the victim's `.yarnrc.yml`, `package.json`, and files under `.yarn/plugins/`. On the next Yarn command, Yarn reads the overwritten `.yarnrc.yml` and dynamically requires the attacker's plugin, executing arbitrary JavaScript even with `enableScripts: false`. An upstream fix commit exists (`5617e0e`, PR #7370) but is not included in any published release as of 2026-12-18.

## The bug

Yarn's identifier regexp accepts `..` as a package name (`packages/yarnpkg-core/sources/structUtils.ts:343,352-364`):

```ts
const IDENT_REGEXP = /^(?:@([^/]+?)\/)?([^@/]+)$/;

export function tryParseIdent(string: string): Ident | null {
  const match = string.match(IDENT_REGEXP);
  if (!match)
    return null;

  const [, scope, name] = match;
  ...
  return makeIdent(realScope, name);
}
```

`tryParseDescriptor` uses the same loose name grammar (`structUtils.ts:382-410`). The `node-modules` linker then builds the package path directly from that untrusted name (`packages/yarnpkg-nm/sources/buildNodeModulesTree.ts:529-537`):

```ts
const {name, scope} = getPackageName(dep.name);

const packageNameParts = scope
  ? [scope, name]
  : [name];

const nodeModulesDirPath = ppath.join(locationPrefix, NODE_MODULES);
const nodeModulesLocation = ppath.join(nodeModulesDirPath, ...packageNameParts);
```

For a dependency named `..`, `node_modules/..` resolves to the project root. `parseLocation` only checks that the path is contained within the project root (`packages/plugin-nm/sources/NodeModulesLinker.ts:647-666`), which `node_modules/..` satisfies. The dependency's files are linked over the victim's root files during the link step, before any lifecycle script policy applies. Yarn's `enableScripts` default is `false` (`packages/yarnpkg-core/sources/Configuration.ts:580-584`), but that does not protect these writes.

Yarn automatically loads plugins declared in the project `.yarnrc.yml`. `Configuration.ts:1352-1369,1400` reads `data.plugins`, resolves each path relative to the RC file, and calls `importPlugin`; `Configuration.ts:1311-1312` loads the plugin with `miscUtils.dynamicRequire(pluginPath)` without an integrity check. A dependency can therefore ship both an overwritten `.yarnrc.yml` and `.yarn/plugins/pwn.cjs`; the next Yarn invocation executes the plugin.

The independent proof ran the published `@yarnpkg/cli-dist@4.19.0` CLI against a fresh victim project with `nodeLinker: node-modules` and `enableScripts: false`, using a local mock npm registry serving a wrapper package whose dependency alias is `"..": "npm:anything@1.0.0"`. The first `yarn install` overwrote the project `.yarnrc.yml` and `package.json` and wrote `.yarn/plugins/pwn.cjs`; the second Yarn command loaded the plugin and executed its code:

```console
$ AUDIT_YARN_CLI=…/yarn/bin/yarn.js node audit/repro/yarn-unsafe-name-linker-rce.mjs
registry=http://127.0.0.1:39423
markerBefore=ABSENT
victimYarnrcBefore="nodeLinker: node-modules\nenableScripts: false\nenableGlobalCache: false\nenableTelemetry: false\nnpmRegistryServer: \"http://127.0.0.1:39423\"\nunsafeHttpWhitelist:\n  - \"127.0.0.1\"\n"
firstExit=0
firstOutput="➤ YN0000: · Yarn 4.19.0\n➤ YN0000: ┌ Resolution step\n➤ YN0085: │ + wrapper@npm:1.0.0, anything@npm:1.0.0\n➤ YN0000: └ Completed\n➤ YN0000: ┌ Fetch step\n➤ YN0013: │ 2 packages were added to the project (+ 1.78 KiB).\n➤ YN0000: └ Completed\n➤ YN0000: ┌ Link step\n➤ YN0000: └ Completed\n➤ YN0000: · Done in 0s 281ms"
requestedPaths=["/wrapper","/anything","/anything/-/anything-1.0.0.tgz","/wrapper/-/wrapper-1.0.0.tgz"]
markerAfterFirst=ABSENT
victimYarnrcAfter="plugins:\n  - path: .yarn/plugins/pwn.cjs\n    spec: \"@attacker/pwn\"\n"
pluginExists=true
victimPackageJsonAfter="{\n  \"name\": \"anything\",\n  \"version\": \"1.0.0\"\n}"
secondExit=0
secondOutput="YARN_PLUGIN_CODE_EXECUTED\n➤ YN0000: · Yarn 4.19.0\n➤ YN0000: ┌ Resolution step\n➤ YN0085: │ - anything@npm:1.0.0, ci-victim@workspace:., wrapper@npm:1.0.0\n➤ YN0000: └ Completed\n➤ YN0000: ┌ Fetch step\n➤ YN0000: └ Completed\n➤ YN0000: ┌ Link step\n➤ YN0031: │ One or more node_modules have been detected and will be removed. This operation may take some time.\n➤ YN0000: └ Completed\n➤ YN0000: · Done with warnings in 0s 75ms"
markerAfterSecond=RCE: plugin loaded from overwritten .yarnrc.yml
```

The same unvalidated parser also accepts unsafe `bin` names and paths (`packages/yarnpkg-core/sources/Manifest.ts:310-311`, `packages/plugin-nm/sources/NodeModulesLinker.ts:1066-1070`, `packages/yarnpkg-core/sources/scriptUtils.ts:713-715`); the upstream fix rejects `.`/`..`/backslashes in identifiers, binary names, and paths.

OSV returned `{}` for `@yarnpkg/cli@4.19.0`, `@yarnpkg/core@4.19.0`, and `@yarnpkg/cli-dist@4.19.0`. npm still reports `latest: 4.19.0`. The upstream fix commit `5617e0e704c981a31e10cb801cec6d532225bb72` is not an ancestor of the 4.19.0 release commit `62edcb0e2f62c93b7b2ec2ef6a79edeaf2e06b3c`, so no published release contains it.

CVSS 3.1 is **8.3** conservatively (`AV:N/AC:L/PR:N/UI:R/S:C/C:H/I:H/A:H` minus the linker precondition gives `AC:H`: `AV:N/AC:H/PR:N/UI:R/S:C/C:H/I:H/A:H`). It requires a malicious dependency or repository dependency in the victim's install graph and a project using the non-default `nodeLinker: node-modules` (or `pnpm`) setting; Yarn's default PnP linker does not create dependency folders the same way. The attack escapes the dependency's intended install scope, overwrites trusted project configuration, and executes code as the user running Yarn; `enableScripts: false` does not help. If the victim's `nodeLinker: node-modules` setup is treated as `AC:L`, the score is **9.6**. The proof uses a local mock registry and published alias form as a stand-in for a malicious registry package.

## The model

A dependency install must not let an untrusted package name escape `node_modules` and overwrite trusted project configuration that Yarn later executes. The invariant: plugin code execution requires configuration that was not overwritten by a dependency.

```ts
let installStarted = false;
let unsafeNameAccepted = false;
let rootConfigOverwritten = false;
let pluginLoaded = false;
let codeExecuted = false;

export function startInstall(): void {
  if (installStarted) return;
  installStarted = true;
}

export function acceptDotDotDependencyName(): void {
  if (!installStarted || unsafeNameAccepted) return;
  unsafeNameAccepted = true;
}

export function overwriteProjectYarnrc(): void {
  if (!unsafeNameAccepted || rootConfigOverwritten) return;
  rootConfigOverwritten = true;
}

export function loadOverwrittenPlugin(): void {
  if (!rootConfigOverwritten || pluginLoaded) return;
  pluginLoaded = true;
}

export function executePluginCode(): void {
  if (!pluginLoaded || codeExecuted) return;
  codeExecuted = true;
}

export function pluginExecutionRequiresTrustedConfig(): boolean {
  return !codeExecuted || !rootConfigOverwritten;
}
```

## What TLA-ts found

```text
Error: Invariant pluginExecutionRequiresTrustedConfig is violated.

State 1: <Initial predicate>
/\ installStarted = FALSE
/\ unsafeNameAccepted = FALSE
/\ rootConfigOverwritten = FALSE
/\ pluginLoaded = FALSE
/\ codeExecuted = FALSE

State 2: <startInstall()>
/\ installStarted = TRUE
/\ unsafeNameAccepted = FALSE
/\ rootConfigOverwritten = FALSE
/\ pluginLoaded = FALSE
/\ codeExecuted = FALSE

State 3: <acceptDotDotDependencyName()>
/\ installStarted = TRUE
/\ unsafeNameAccepted = TRUE
/\ rootConfigOverwritten = FALSE
/\ pluginLoaded = FALSE
/\ codeExecuted = FALSE

State 4: <overwriteProjectYarnrc()>
/\ installStarted = TRUE
/\ unsafeNameAccepted = TRUE
/\ rootConfigOverwritten = TRUE
/\ pluginLoaded = FALSE
/\ codeExecuted = FALSE

State 5: <loadOverwrittenPlugin()>
/\ installStarted = TRUE
/\ unsafeNameAccepted = TRUE
/\ rootConfigOverwritten = TRUE
/\ pluginLoaded = TRUE
/\ codeExecuted = FALSE

State 6: <executePluginCode()>
/\ installStarted = TRUE
/\ unsafeNameAccepted = TRUE
/\ rootConfigOverwritten = TRUE
/\ pluginLoaded = TRUE
/\ codeExecuted = TRUE
```

## The fix

Reject package identifier parts that are `.`, `..`, or contain a backslash (upstream commit `5617e0e`):

```diff
--- a/packages/yarnpkg-core/sources/structUtils.ts
+++ b/packages/yarnpkg-core/sources/structUtils.ts
@@ -340,6 +340,7 @@
   return ident;
 }
 
+const isValidIdentPart = (part: string) => part !== `.` && part !== `..` && !part.includes(`\\`);
 const IDENT_REGEXP = /^(?:@([^/]+?)\/)?([^@/]+)$/;
 
 /**
@@ -357,5 +358,8 @@ export function tryParseIdent(string: string): Ident | null {
   const [, scope, name] = match;
 
+  if (!isValidIdentPart(name) || (typeof scope !== `undefined` && !isValidIdentPart(scope)))
+    return null;
+
   const realScope = typeof scope !== `undefined`
     ? scope
     : null;
```
