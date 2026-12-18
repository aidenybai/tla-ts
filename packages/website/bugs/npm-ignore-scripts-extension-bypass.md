# npm 12.2.3 executes `.npm-extension.cjs` from git dependencies despite `--ignore-scripts` and `--ignore-extension`

`npm@12.2.3` is the latest npm release. npm's `--ignore-scripts` option is documented to imply `--ignore-extension`, disabling root `.npm-extension.cjs` / `.npm-extension.mjs` code. However, `pacote`'s `DirFetcher` constructs its packing Arborist without forwarding `ignoreExtension`, and `GitFetcher` prepares git dependencies with an inner `npm install` that lacks `--ignore-extension` and constructs a `DirFetcher` without `ignoreExtension: true`. A malicious git dependency or an untrusted directory passed to `npm pack --ignore-scripts --ignore-extension` therefore executes its `.npm-extension.cjs` anyway. An upstream fix commit exists in pacote (`d61072d`, PR #536) but is not included in npm 12.2.3 or pacote 22.0.2.

## The bug

`--ignore-scripts` is documented to disable extension execution (`node_modules/npm/node_modules/@npmcli/config/lib/definitions/definitions.js:1046-1075`):

```js
'ignore-extension': new Definition('ignore-extension', {
  description: `If true, npm does not import or execute a root \`.npm-extension.mjs\` /
    \`.npm-extension.cjs\` file (or one selected via \`extension-file\`).`,
...
  description: `Setting \`ignore-scripts\` also disables \`.npm-extension\` execution,
    as if \`ignore-extension\` were set.`,
...
    if (flatOptions.ignoreScripts) {
      flatOptions.ignoreExtension = true
```

But `DirFetcher` builds an Arborist to load the tree without forwarding that option (`node_modules/npm/node_modules/pacote/lib/dir.js:76-82`):

```js
this.#prepareDir()
  .then(async () => {
    if (!this.tree) {
      const arb = new this.Arborist({ path: this.resolved })
      this.tree = await arb.loadActual()
    }
    return packlist(this.tree, { path: this.resolved, prefix, workspaces, globalIgnoreFile })
  })
```

`Arborist.loadActual()` loads a root `.npm-extension.cjs`; the `ignoreExtension` flag is the only guard in front of that loading. Because `DirFetcher` drops it, `npm pack --ignore-scripts --ignore-extension` imports the package's extension. For git dependencies, `GitFetcher` runs an inner `npm install` in the clone before packing it (`node_modules/npm/node_modules/pacote/lib/git.js:186-202`):

```js
return npm(
  this.npmBin,
  [].concat(this.npmInstallCmd).concat(this.npmCliConfig),
  dir,
  { ...process.env, _PACOTE_NO_PREPARE_: noPrepare.join('\n') },
  { message: 'git dep preparation failed' }
)
```

That inner install treats the cloned dependency as a root project and executes its `.npm-extension.cjs`; the subsequent `DirFetcher` at `git.js:217-222` also omits `ignoreExtension: true`.

A fresh install of `npm@12.2.3` was tested with a local git dependency containing `.npm-extension.cjs` and with `npm pack --ignore-scripts --ignore-extension` on a directory containing the same extension. Both commands exited 0 and executed the extension top-level code:

```console
$ NPM12_CLI=…/npm/node_modules/npm/bin/npm-cli.js node audit/repro/npm-ignore-scripts-extension-bypass.mjs
npmVersion=12.2.3
markerBeforeInstall=ABSENT
installExit=0
installOutput="added 1 package in 1s"
markerAfterInstall=NPM_GIT_DEP_EXTENSION_EXECUTED
packMarkerBefore=ABSENT
packExit=0
packOutput="packtest-1.0.0.tgz\nnpm notice\nnpm notice 📦  packtest@1.0.0\nnpm notice Tarball Contents\nnpm notice 26B index.js\nnpm notice 46B package.json\nnpm notice Tarball Details\nnpm notice name: packtest\nnpm notice version: 1.0.0\nnpm notice filename: packtest-1.0.0.tgz\nnpm notice package size: 190 B\nnpm notice unpacked size: 72 B\nnpm notice shasum: 3dcf75ea88e36111f512ff262b816784e42437fd\nnpm notice integrity: sha512-fQn5DsMPvDV6A[...]82d3zhQJqE6ww==\nnpm notice total files: 2\nnpm notice"
packMarkerAfter=NPM_PACK_EXTENSION_EXECUTED
tarballCreated=true
```

The proof used `git+file://` for the malicious dependency; a remote `git+https://` dependency reaches the same `GitFetcher` preparation path. OSV returned `{}` for `npm@12.2.3` and `pacote@22.0.2`. npm 12.2.3 bundles `pacote@22.0.1`; latest `pacote@22.0.2` still contains the bug, and fix commit `d61072dc501e490a9427d4600586a9daaf3b193e` / PR #536 (2026-12-07) is unreleased.

CVSS 3.1 for the git dependency path is **8.8** (`AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:H/A:H`), or **9.8** if an unattended CI job runs the install (`UI:N`). It requires npm 12's `allow-git` setting to permit the dependency (`root` for a root `package.json` dependency, or `all`; default is `none`) and requires the victim to install a malicious git dependency without `--strict-allow-scripts`; `--ignore-scripts` and `--ignore-extension` are the flags the victim believes are protecting them. The `npm pack` path is local and lower severity, but still violates the explicit ignore flags. The fix adds `--ignore-extension` and `npm_config_ignore_extension=true` to git preparation and forwards `ignoreExtension` in `DirFetcher`.

## The model

An explicit `--ignore-scripts` / `--ignore-extension` policy must prevent extension code from executing during git dependency preparation and packing. The invariant: when extension execution is disabled, no dependency extension code runs.

```ts
let installStarted = false;
let ignoreScriptsSet = false;
let gitDependencyPrepared = false;
let extensionLoaded = false;
let extensionCodeExecuted = false;

export function startInstall(): void {
  if (installStarted) return;
  installStarted = true;
}

export function setIgnoreScripts(): void {
  if (!installStarted || ignoreScriptsSet) return;
  ignoreScriptsSet = true;
}

export function prepareGitDependency(): void {
  if (!installStarted || gitDependencyPrepared) return;
  gitDependencyPrepared = true;
}

export function loadDependencyExtension(): void {
  if (!gitDependencyPrepared || extensionLoaded) return;
  extensionLoaded = true;
}

export function executeExtensionCode(): void {
  if (!extensionLoaded || extensionCodeExecuted) return;
  extensionCodeExecuted = true;
}

export function extensionCodeRequiresIgnoreDisabled(): boolean {
  return !extensionCodeExecuted || !ignoreScriptsSet;
}
```

## What TLA-ts found

```text
Error: Invariant extensionCodeRequiresIgnoreDisabled is violated.

State 1: <Initial predicate>
/\ installStarted = FALSE
/\ ignoreScriptsSet = FALSE
/\ gitDependencyPrepared = FALSE
/\ extensionLoaded = FALSE
/\ extensionCodeExecuted = FALSE

State 2: <startInstall()>
/\ installStarted = TRUE
/\ ignoreScriptsSet = FALSE
/\ gitDependencyPrepared = FALSE
/\ extensionLoaded = FALSE
/\ extensionCodeExecuted = FALSE

State 3: <setIgnoreScripts()>
/\ installStarted = TRUE
/\ ignoreScriptsSet = TRUE
/\ gitDependencyPrepared = FALSE
/\ extensionLoaded = FALSE
/\ extensionCodeExecuted = FALSE

State 4: <prepareGitDependency()>
/\ installStarted = TRUE
/\ ignoreScriptsSet = TRUE
/\ gitDependencyPrepared = TRUE
/\ extensionLoaded = FALSE
/\ extensionCodeExecuted = FALSE

State 5: <loadDependencyExtension()>
/\ installStarted = TRUE
/\ ignoreScriptsSet = TRUE
/\ gitDependencyPrepared = TRUE
/\ extensionLoaded = TRUE
/\ extensionCodeExecuted = FALSE

State 6: <executeExtensionCode()>
/\ installStarted = TRUE
/\ ignoreScriptsSet = TRUE
/\ gitDependencyPrepared = TRUE
/\ extensionLoaded = TRUE
/\ extensionCodeExecuted = TRUE
```

## The fix

Forward `ignoreExtension` to the packing Arborist and block extension loading in git dependency preparation (upstream pacote commit `d61072d`):

```diff
--- a/lib/dir.js
+++ b/lib/dir.js
@@ -76,7 +76,10 @@
     this.#prepareDir()
       .then(async () => {
         if (!this.tree) {
-          const arb = new this.Arborist({ path: this.resolved })
+          const arb = new this.Arborist({
+            path: this.resolved,
+            ignoreExtension: this.opts.ignoreExtension,
+          })
           this.tree = await arb.loadActual()
         }
         return packlist(this.tree, { path: this.resolved, prefix, workspaces, globalIgnoreFile })
--- a/lib/git.js
+++ b/lib/git.js
@@ -16,4 +16,6 @@
 const hashre = /^[a-f0-9]{40,64}$/
 
+const npmre = /(?:^|[/\\])npm(?:(?:-cli)?\.js|\.cmd|\.exe)?$/i
+
 // get the repository url.
 // prefer https if there's auth, since ssh will drop that.
@@ -193,9 +195,15 @@
       // the DirFetcher will do its own preparation to run the prepare scripts
       // All we have to do is put the deps in place so that it can succeed.
+      // only npm loads .npm-extension, so only npm gets the flag
       return npm(
         this.npmBin,
-        [].concat(this.npmInstallCmd).concat(this.npmCliConfig),
+        [].concat(this.npmInstallCmd).concat(this.npmCliConfig)
+          .concat(npmre.test(this.npmBin) ? '--ignore-extension' : []),
         dir,
-        { ...process.env, _PACOTE_NO_PREPARE_: noPrepare.join('\n') },
+        {
+          ...process.env,
+          _PACOTE_NO_PREPARE_: noPrepare.join('\n'),
+          npm_config_ignore_extension: 'true',
+        },
         { message: 'git dep preparation failed' }
       )
@@ -219,5 +226,6 @@
           Arborist: this.Arborist,
           resolved: null,
           integrity: null,
+          ignoreExtension: true,
         })
         const dirStream = df[_.tarballFromResolved]()
```
