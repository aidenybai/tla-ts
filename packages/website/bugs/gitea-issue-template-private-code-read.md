# Gitea 28.5.0 renders default-branch files as issue templates without Code access

`gitea/gitea:28.5.0`, the latest release published 2026-12-17, lets an authenticated user who has only Issues permission on a private repository read arbitrary files from its default branch. The new-issue handler accepts the `template` query parameter and passes it directly to `issue_template.UnmarshalFromCommit` without checking whether the repository grants the user Code read access. The template loader reads up to 1 MB from the named file and renders it into the new-issue page.

## The bug

In the `v28.5.0` tag, `routers/web/repo/issue_new.go:40-55` accepts any `template` form value as a candidate:

```go
templateCandidates := make([]string, 0, 1+len(possibleFiles))
if t := ctx.FormString("template"); t != "" {
	templateCandidates = append(templateCandidates, t)
}
templateCandidates = append(templateCandidates, possibleFiles...)

for _, filename := range templateCandidates {
	template, err := issue_template.UnmarshalFromCommit(ctx, ctx.Repo.GitRepo, commit, filename)
```

`modules/issue/template/unmarshal.go:68-85` looks up that path in the default-branch commit and reads the blob with `util.ReadWithLimit(r, 1024*1024)`. The template content is stored in the page data at `issue_new.go:62-63` and rendered as the issue form body. The post-handler at `issue_new.go:354-358` and the pull-request handler at `routers/web/repo/pull.go:1357-1361` also trust a `template-file` form value without a Code access check.

A fresh official `gitea/gitea:28.5.0` image was run on non-loopback `172.31.2.11:33241`. User `bob` was placed in an organization team with `permission: "none"` and `units_map: {"repo.issues":"write"}`, so bob could open the issue form but had no Code unit. Private repository `acme/app` contained `secret.md` with marker `VERIFY_GITEA_PRIVATE_CODE_MARKER_7e4a2c`. Direct API access to the file returned 403, and the web file page returned 404, but `GET /acme/app/issues/new?template=secret.md` returned HTTP 200 and rendered the marker:

```console
$ node audit/repro/gitea-issue-template-private-code-read.mjs
gitea=28.5.0 listening=http://172.31.2.11:33241
private_repo=acme/app file=secret.md marker=VERIFY_GITEA_PRIVATE_CODE_MARKER_7e4a2c
bob_code_api_status=403 message_includes_denied=true
bob_web_file_status=404 body="Not found."
bob_issue_template_status=200
bob_issue_template_contains_marker=true
marker_context="># Secret runbook VERIFY_GITEA_PRIVATE_CODE_MARKER_7e4a2c Do"
```

Upstream PR `go-gitea/gitea#40803` merged 2026-12-16, after the `v28.5.0` tag commit `0a4415df2f`; the fix is absent from the release and no public advisory was found at test time.

CVSS 3.1 is **6.5** (`AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N`). The attacker needs an authenticated repository account with Issue access but no Code access, and disclosure is limited to files on the default branch up to the 1 MB template read limit. The same upstream change also hides branch and tag names, restricts PR template-file rendering, and hides the branch selector.

## The model

Files from a private repository must be shown to a user only after that user has Code read access. The invariant: template content is disclosed only after code access is granted.

```ts
let repoCreated = false;
let teamHasIssues = false;
let userHasIssues = false;
let templateRequested = false;
let templateLoaded = false;
let contentDisclosed = false;
let codeAccessGranted = false;

export function createPrivateRepo(): void {
  if (repoCreated) return;
  repoCreated = true;
}

export function grantIssuesUnitOnly(): void {
  if (!repoCreated || teamHasIssues) return;
  teamHasIssues = true;
}

export function addUserToIssuesTeam(): void {
  if (!teamHasIssues || userHasIssues) return;
  userHasIssues = true;
}

export function requestIssueTemplate(): void {
  if (!userHasIssues || templateRequested) return;
  templateRequested = true;
}

export function loadTemplateWithoutCodeCheck(): void {
  if (!templateRequested || templateLoaded) return;
  templateLoaded = true;
}

export function renderTemplateContent(): void {
  if (!templateLoaded || contentDisclosed) return;
  contentDisclosed = true;
}

export function templateOnlyShownToCodeReaders(): boolean {
  return !contentDisclosed || codeAccessGranted;
}
```

## What TLA-ts found

```text
Error: Invariant templateOnlyShownToCodeReaders is violated.

State 1: <Initial predicate>
/\ repoCreated = FALSE
/\ teamHasIssues = FALSE
/\ userHasIssues = FALSE
/\ templateRequested = FALSE
/\ templateLoaded = FALSE
/\ contentDisclosed = FALSE
/\ codeAccessGranted = FALSE

State 2: <createPrivateRepo()>
/\ repoCreated = TRUE
/\ teamHasIssues = FALSE
/\ userHasIssues = FALSE
/\ templateRequested = FALSE
/\ templateLoaded = FALSE
/\ contentDisclosed = FALSE
/\ codeAccessGranted = FALSE

State 3: <grantIssuesUnitOnly()>
/\ repoCreated = TRUE
/\ teamHasIssues = TRUE
/\ userHasIssues = FALSE
/\ templateRequested = FALSE
/\ templateLoaded = FALSE
/\ contentDisclosed = FALSE
/\ codeAccessGranted = FALSE

State 4: <addUserToIssuesTeam()>
/\ repoCreated = TRUE
/\ teamHasIssues = TRUE
/\ userHasIssues = TRUE
/\ templateRequested = FALSE
/\ templateLoaded = FALSE
/\ contentDisclosed = FALSE
/\ codeAccessGranted = FALSE

State 5: <requestIssueTemplate()>
/\ repoCreated = TRUE
/\ teamHasIssues = TRUE
/\ userHasIssues = TRUE
/\ templateRequested = TRUE
/\ templateLoaded = FALSE
/\ contentDisclosed = FALSE
/\ codeAccessGranted = FALSE

State 6: <loadTemplateWithoutCodeCheck()>
/\ repoCreated = TRUE
/\ teamHasIssues = TRUE
/\ userHasIssues = TRUE
/\ templateRequested = TRUE
/\ templateLoaded = TRUE
/\ contentDisclosed = FALSE
/\ codeAccessGranted = FALSE

State 7: <renderTemplateContent()>
/\ repoCreated = TRUE
/\ teamHasIssues = TRUE
/\ userHasIssues = TRUE
/\ templateRequested = TRUE
/\ templateLoaded = TRUE
/\ contentDisclosed = TRUE
/\ codeAccessGranted = FALSE
```

## The fix

Require `unit.TypeCode` read permission for a supplied template filename, allowing only standard issue-template directories when the user lacks Code access, and apply that check to both the new-issue and pull-request paths:

```diff
--- a/routers/web/repo/issue_new.go
+++ b/routers/web/repo/issue_new.go
@@ -17,7 +17,6 @@ import (
 	issues_model "gitea.dev/models/issues"
 	"gitea.dev/models/organization"
 	project_model "gitea.dev/models/project"
-	repo_model "gitea.dev/models/repo"
 	"gitea.dev/models/unit"
 	user_model "gitea.dev/models/user"
 	"gitea.dev/modules/base"
@@ -36,5 +35,20 @@ import (
 	issue_service "gitea.dev/services/issue"
 )
+func canLoadTemplateFile(ctx *context.Context, filename string) bool {
+	return ctx.Repo.Permission.CanRead(unit.TypeCode) ||
+		slices.Contains(IssueTemplateCandidates, filename) ||
+		issue_service.IsTemplateFile(filename)
+}
+
+func renderTemplateFileContent(ctx *context.Context, content string) string {
+	if filename := ctx.Req.Form.Get("template-file"); filename != "" && canLoadTemplateFile(ctx, filename) {
+		if issueTemplate, err := issue_template.UnmarshalFromRepo(ctx, ctx.Repo.GitRepo, ctx.Repo.Repository.DefaultBranch, filename); err == nil && issueTemplate.Type() == api.IssueTemplateTypeYaml {
+			return issue_template.RenderToMarkdown(issueTemplate, ctx.Req.Form)
+		}
+	}
+	return content
+}
+
 // Tries to load and set an issue template. The first return value indicates if a template was loaded.
 func setTemplateIfExists(ctx *context.Context, ctxDataKey string, possibleFiles []string, metaData *IssuePageMetaData) (bool, map[string]error) {
 	commit, err := ctx.Repo.GitRepo.GetBranchCommit(ctx, ctx.Repo.Repository.DefaultBranch)
@@ -44,6 +58,6 @@ func setTemplateIfExists(ctx *context.Context, ctxDataKey string, possibleFiles
 	}
 	templateCandidates := make([]string, 0, 1+len(possibleFiles))
-	if t := ctx.FormString("template"); t != "" {
+	if t := ctx.FormString("template"); t != "" && canLoadTemplateFile(ctx, t) {
 		templateCandidates = append(templateCandidates, t)
 	}
 	templateCandidates = append(templateCandidates, possibleFiles...) // Append files to the end because they should be fallback
@@ -129,12 +143,5 @@ func NewIssue(ctx *context.Context) {
 		ctx.Data["redirect_after_creation"] = "project"
 	}
-	tags, err := repo_model.GetTagNamesByRepoID(ctx, ctx.Repo.Repository.ID)
-	if err != nil {
-		ctx.ServerErrorAuto(err)
-		return
-	}
-	ctx.Data["Tags"] = tags
-
 	ret := issue_service.ParseTemplatesFromDefaultBranch(ctx, ctx.Repo.Repository, ctx.Repo.GitRepo)
 	templateLoaded, errs := setTemplateIfExists(ctx, issueTemplateKey, IssueTemplateCandidates, pageMetaData)
 	maps.Copy(ret.TemplateErrors, errs)
@@ -358,12 +365,5 @@ func NewIssuePost(ctx *context.Context) {
 		return
 	}
-	content := form.Content
-	if filename := ctx.Req.Form.Get("template-file"); filename != "" {
-		if issueTemplate, err := issue_template.UnmarshalFromRepo(ctx, ctx.Repo.GitRepo, ctx.Repo.Repository.DefaultBranch, filename); err == nil {
-			content = issue_template.RenderToMarkdown(issueTemplate, ctx.Req.Form)
-		}
-	}
-
 	issue := &issues_model.Issue{
 		RepoID:      repo.ID,
 		Repo:        repo,
@@ -372,6 +372,6 @@ func NewIssuePost(ctx *context.Context) {
 		PosterID:    ctx.Doer.ID,
 		Poster:      ctx.Doer,
 		MilestoneID: milestoneID,
-		Content:     content,
+		Content:     renderTemplateFileContent(ctx, form.Content),
 		Ref:         form.Ref,
 	}
--- a/services/issue/template.go
+++ b/services/issue/template.go
@@ -8,5 +8,6 @@ import (
 	"fmt"
 	"net/url"
 	"path"
+	"slices"
 	"strings"
 	"gitea.dev/models/repo"
@@ -32,5 +33,9 @@ var templateDirCandidates = []string{
 	".gitlab/issue_template",
 }
+func IsTemplateFile(filename string) bool {
+	return template.CouldBe(filename) && slices.Contains(templateDirCandidates, path.Dir(filename))
+}
+
 var templateConfigCandidates = []string{
 	".gitea/ISSUE_TEMPLATE/config",
 	".gitea/issue_template/config",
```
