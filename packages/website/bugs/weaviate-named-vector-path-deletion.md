# Weaviate v1.41.3 named-vector path traversal lets a schema updater delete arbitrary container directories

`semitechnologies/weaviate:1.41.3`, released 2026-12-10, accepts a named-vector key containing path separators and `..` during a schema update. Dropping that vector persists a durable `none` marker even though cleanup-task enqueue fails, and loading a new tenant shard joins the unvalidated name to the shard path and calls `os.RemoveAll`. A user allowed to update a collection schema can therefore recursively delete arbitrary files and directories visible to the Weaviate process, including host bind mounts. The official image runs as root (`uid=0`).

## The bug

In the `v1.41.3` tag (`1f4003d784f4902ad66c5a800a6ce8d7064ddaae`), `validateVectorSettingsAgainst` at `usecases/schema/class.go:1569-1571` delegates to `validateVectorSettingsFor`. Its loop over named vectors at `usecases/schema/class.go:1633-1659` validates the vectorizer and index type but never checks that the map key is a valid target-vector name:

```go
for name, cfg := range class.VectorConfig {
    if modelsext.IsVectorIndexDropped(cfg) {
        continue
    }
    if vm, ok := cfg.Vectorizer.(map[string]interface{}); ok && len(vm) == 1 {
        for vectorizer := range vm {
            if err := h.validateVectorizer(vectorizer); err != nil {
                return fmt.Errorf("target vector %q: %w", name, err)
            }
        }
    }
```

`PUT /v1/schema/{class}` adds the malicious key to the persisted schema even though updating the existing shard's vector-index mapping rejects the physical ID and returns HTTP 422.

`DeleteClassVectorIndex` at `usecases/schema/property.go:254-333` does not validate the target name either. It rewrites the entry to `VectorIndexType: none` at lines 308-311, then calls `enqueueDropVectorIndexCleanup` at line 328. The task payload decoder at `adapters/repos/db/drop_vector_index_payload.go:517-522` already rejects names containing `/`, `\`, or `..`, so enqueue fails. The error is only logged as a warning at `property.go:329-330`, leaving the dropped-vector marker in the schema:

```go
for _, t := range p.Targets {
    // Targets are filepath.Joined and os.RemoveAll'd by removeVectorIndexFiles;
    // reject empty / separators / ".." so a target can't escape the shard dir.
    if t == "" || strings.ContainsAny(t, `/\`) || strings.Contains(t, "..") {
        return nil, fmt.Errorf("drop-vector-index payload has an invalid target name %q", t)
    }
}
```

Creating a new tenant loads a new shard. `NewShard` calls `ensureFilesAreRemovedForDroppedVectorIndexes` at `adapters/repos/db/shard_init.go:55`, which loops dropped entries at `adapters/repos/db/shard_drop_vector_index_helper.go:38-52`. In `removeVectorIndexFiles` at lines 85-149, a fresh shard has no vector-index mapping format version, so `readVectorIndexRecordOffline` (`adapters/repos/db/shard_vector_mapping.go:395-409`) returns `initialized=false`. The `!initialized` branch at lines 103-106 calls `helpers.VectorIndexArtifactsFor(targetVector, otherTargetVectors)`. That function at `adapters/repos/db/helpers/helpers.go:283-316` has no path-component check; `vectorIndexArtifactNames` at lines 178-211 calls `GetVectorsBucketName(targetVector)` (`helpers.go:40-45`), which returns `vectors_<targetVector>`. Lines 137-143 join the bucket name to `lsmDir` and lines 145-149 call `os.RemoveAll`:

```go
lsmDir := filepath.Join(indexPath, shardName, "lsm")
shardDir := filepath.Join(indexPath, shardName)
...
case !initialized:
    id = helpers.VectorIndexIDForTarget(targetVector)
    artifacts = helpers.VectorIndexArtifactsFor(targetVector, otherTargetVectors)
...
for _, bucket := range artifacts.LSMBuckets {
    dirs = append(dirs, filepath.Join(lsmDir, bucket))
}
...
for _, dir := range dirs {
    if err := os.RemoveAll(dir); err != nil {
        return fmt.Errorf("remove %s: %w", dir, err)
    }
}
```

For target vector `../../../../../../../../victim/important`, `filepath.Join` resolves `vectors_../../../../../../../../victim/important` from `/var/lib/weaviate/victimmt/tenant2/lsm` to `/victim/important`. The same unguarded artifact helper also feeds `removeUnrecordedVectorIndexes` at `adapters/repos/db/shard_init_vector_mapping.go:255-279`.

A fresh official `semitechnologies/weaviate@sha256:e300d41faf1cff599b567b3120c658a5bb7edc7eef8334951316cafb2ae814c2` image (created 2026-12-10T10:03:26.013525298Z) was started on non-loopback `172.31.2.11:34510` with a host directory bind-mounted at `/victim`. The collection was multi-tenant with existing tenant `tenant1`. Adding the malicious named vector returned HTTP 422 yet persisted the entry; dropping its index returned 200 and persisted `none`; creating `tenant2` deleted the bind-mounted `/victim/important/secret.txt` while `/victim/keep/control.txt` remained:

```console
$ node audit/repro/weaviate-named-vector-path-deletion.mjs
image=semitechnologies/weaviate@sha256:e300d41faf1cff599b567b3120c658a5bb7edc7eef8334951316cafb2ae814c2 id=sha256:e300d41faf1cff599b567b3120c658a5bb7edc7eef8334951316cafb2ae814c2 created=2026-12-10T10:03:26.013525298Z
weaviate listening=http://172.31.2.11:34510 ready=200 container_uid=0
meta: status=200 version=1.41.3
create class VictimMT status=200
create tenant1 status=200
add malicious vector status=422 invalid_physical_id_rejected=true
vectorConfig after PUT={"../../../../../../../../victim/important":"hnsw","good":"hnsw"}
drop malicious vector index status=200
vectorConfig after DELETE={"../../../../../../../../victim/important":"none","good":"hnsw"}
before tenant2: important_secret=true important_dir=true keep_control=true
create tenant2 status=200
after tenant2: important_secret=false important_dir=false keep_control=true
logs: marker_enqueue_failed=true invalid_payload=true shard_created=true
RESULT: arbitrary /victim/important deleted; control preserved
```

Exact-version OSV queries for `github.com/weaviate/weaviate` at `1.41.3` and `v1.41.3` returned `{}`. The package-wide OSV query returned 8 advisories, all with fixed ranges ending at `1.38.0-rc.0` or earlier. GitHub's latest release is `v1.41.3` from 2026-12-10. Upstream PR `#14125` (merge commit `ae5efd24b198d336dd7f6e9315397a906afbc418`, commits `d0d2fac67a17e52314aa7dccc18138e16bd48f57` and `fa702d332fb3308bdd5c22a168c67d5b9d502666`, 2026-12-14) validates new named-vector names, rejects drops whose cleanup task would reject the name, and makes non-path-component names own no artifacts. No release tag contains the fix as of 2026-12-19.

CVSS 3.1 is **6.5** (`AV:N/AC:L/PR:H/UI:N/S:U/C:N/I:H/A:H`). Preconditions: a multi-tenant collection with an existing tenant, and a principal with collection `UPDATE` permission (the authorization check covers collections data and metadata, so metadata-only access is not sufficient). The live reproduction enables anonymous access to keep the HTTP sequence minimal; a standard authenticated deployment still requires schema-update privileges. The deletion reaches paths mounted into the container; files outside the container are affected only when mounted in. No file read, file write, or code execution was shown. If deletion is scored as crossing into host scope, scope changes; the base score above conservatively treats it as container-scope impact.

## The model

Dropped-vector cleanup may delete only artifacts inside the collection's shard directory. The invariant: an outside path is never deleted by the cleanup.

```ts
let tenantExists = false;
let invalidNamedVectorStored = false;
let dropMarkerPersisted = false;
let newTenantShardLoaded = false;
let outsideShardPathDeleted = false;

export function createMultitenantCollectionWithTenant(): void {
  if (tenantExists) return;
  tenantExists = true;
}

export function acceptInvalidNamedVectorOnUpdate(): void {
  if (!tenantExists || invalidNamedVectorStored) return;
  invalidNamedVectorStored = true;
}

export function dropNamedVectorWithoutValidatingName(): void {
  if (!invalidNamedVectorStored || dropMarkerPersisted) return;
  dropMarkerPersisted = true;
}

export function createSecondTenantLoadsNewShard(): void {
  if (!dropMarkerPersisted || newTenantShardLoaded) return;
  newTenantShardLoaded = true;
}

export function joinUnvalidatedVectorNameToShardPath(): void {
  if (!newTenantShardLoaded || outsideShardPathDeleted) return;
  outsideShardPathDeleted = true;
}

export function droppedVectorCleanupStaysWithinShard(): boolean {
  return !outsideShardPathDeleted;
}
```

## What TLA-ts found

```text
Error: Invariant droppedVectorCleanupStaysWithinShard is violated.

State 1: <Initial predicate>
/\ tenantExists = FALSE
/\ invalidNamedVectorStored = FALSE
/\ dropMarkerPersisted = FALSE
/\ newTenantShardLoaded = FALSE
/\ outsideShardPathDeleted = FALSE

State 2: <createMultitenantCollectionWithTenant()>
/\ tenantExists = TRUE
/\ invalidNamedVectorStored = FALSE
/\ dropMarkerPersisted = FALSE
/\ newTenantShardLoaded = FALSE
/\ outsideShardPathDeleted = FALSE

State 3: <acceptInvalidNamedVectorOnUpdate()>
/\ tenantExists = TRUE
/\ invalidNamedVectorStored = TRUE
/\ dropMarkerPersisted = FALSE
/\ newTenantShardLoaded = FALSE
/\ outsideShardPathDeleted = FALSE

State 4: <dropNamedVectorWithoutValidatingName()>
/\ tenantExists = TRUE
/\ invalidNamedVectorStored = TRUE
/\ dropMarkerPersisted = TRUE
/\ newTenantShardLoaded = FALSE
/\ outsideShardPathDeleted = FALSE

State 5: <createSecondTenantLoadsNewShard()>
/\ tenantExists = TRUE
/\ invalidNamedVectorStored = TRUE
/\ dropMarkerPersisted = TRUE
/\ newTenantShardLoaded = TRUE
/\ outsideShardPathDeleted = FALSE

State 6: <joinUnvalidatedVectorNameToShardPath()>
/\ tenantExists = TRUE
/\ invalidNamedVectorStored = TRUE
/\ dropMarkerPersisted = TRUE
/\ newTenantShardLoaded = TRUE
/\ outsideShardPathDeleted = TRUE
```

## The fix

Upstream validates named-vector names on class update, refuses to mark a vector dropped when the cleanup task would reject its name, and makes `VectorIndexArtifactsFor` return no artifacts for a target that is not a single path component:

```diff
diff --git a/adapters/repos/db/drop_vector_index_payload.go b/adapters/repos/db/drop_vector_index_payload.go
index ca69825..99cb2b8 100644
--- a/adapters/repos/db/drop_vector_index_payload.go
+++ b/adapters/repos/db/drop_vector_index_payload.go
@@ -20,6 +20,7 @@ import (
 	"github.com/google/uuid"
 	"github.com/sirupsen/logrus"

+	"github.com/weaviate/weaviate/adapters/repos/db/helpers"
 	"github.com/weaviate/weaviate/cluster/distributedtask"
 	"github.com/weaviate/weaviate/usecases/sharding"
 )
@@ -517,7 +518,7 @@ func decodeDropVectorIndexPayload(data []byte) (*DropVectorIndexTaskPayload, err
 	for _, t := range p.Targets {
 		// Targets are filepath.Joined and os.RemoveAll'd by removeVectorIndexFiles;
 		// reject empty / separators / ".." so a target can't escape the shard dir.
-		if t == "" || strings.ContainsAny(t, `/\`) || strings.Contains(t, "..") {
+		if !helpers.DropTaskAcceptsTargetVector(t) {
 			return nil, fmt.Errorf("drop-vector-index payload has an invalid target name %q", t)
 		}
 	}
diff --git a/adapters/repos/db/helpers/helpers.go b/adapters/repos/db/helpers/helpers.go
index cceed95..6b03ad7 100644
--- a/adapters/repos/db/helpers/helpers.go
+++ b/adapters/repos/db/helpers/helpers.go
@@ -17,6 +17,7 @@ import (

 	"github.com/weaviate/weaviate/entities/models"
 	"github.com/weaviate/weaviate/entities/schema"
+	"github.com/weaviate/weaviate/entities/vectorindex"
 )

 var (
@@ -269,8 +270,20 @@ func VectorIndexArtifactsForID(physicalID string, otherIDs []string) VectorIndex
 // target's artifacts byte-identical to a bucket a live sibling owns. Any
 // artifact a sibling claims is therefore dropped from the list: leaking beats
 // deleting data that is still in use.
+//
+// A targetVector that is not a single path component owns nothing: its
+// artifact paths can resolve outside the shard (e.g. "../../x"), and no index
+// is ever built for such a name, so anything at those paths belongs to
+// someone else. "" owns nothing either: its names are the legacy vector's.
+// An artifact name longer than a file name can be is left out, because no
+// such file can exist and removing it fails.
 func VectorIndexArtifactsFor(targetVector string, otherTargetVectors []string) VectorIndexArtifacts {
+	if !isPathComponent(targetVector) {
+		return VectorIndexArtifacts{}
+	}
 	artifacts := vectorIndexArtifactNames(targetVector)
+	artifacts.LSMBuckets = withoutOverlongNames(artifacts.LSMBuckets)
+	artifacts.ShardDirs = withoutOverlongNames(artifacts.ShardDirs)

 	// Skipping the target itself is what keeps its OWN artifacts in the list,
 	// for a caller that passes the whole schema rather than filtering first.
@@ -287,12 +300,13 @@ func VectorIndexArtifactsFor(targetVector string, otherTargetVectors []string) V
 		return artifacts
 	}

-	// Only LSM buckets can collide. Every ShardDirs entry ends in a dotted
-	// suffix (".hnsw.commitlog.d", ".hfresh.d", ".queue.d") and
-	// TargetVectorNameRegex forbids dots in vector names, so no sibling's
-	// artifact can ever equal one — filtering them would be unreachable code.
-	// A future shard directory WITHOUT a dotted suffix would break that and
-	// needs the guard extended.
+	// Only LSM buckets can collide, even for names with dots. Every ShardDirs
+	// entry but the flat metadata file is "vectors_<target>" plus one of
+	// ".hnsw.commitlog.d", ".hnsw.snapshot.d", ".hfresh.d" and ".queue.d"; none
+	// of those suffixes ends with another, so two equal entries have the same
+	// suffix and the same target. The flat metadata file starts with "meta_",
+	// which no other entry does. A new shard directory must keep both
+	// properties or the guard needs extending.
 	keptBuckets := artifacts.LSMBuckets[:0:0]
 	for _, name := range artifacts.LSMBuckets {
 		if _, clash := protected[name]; clash {
@@ -304,6 +318,112 @@ func VectorIndexArtifactsFor(targetVector string, otherTargetVectors []string) V
 	return artifacts
 }

+// maxFileNameLen is the longest file or directory name the filesystems
+// Weaviate runs on accept. The bound is in bytes, as on Linux; a target
+// vector name is measured in bytes too.
+const maxFileNameLen = 255
+
+// isPathComponent reports whether every artifact name built from targetVector
+// stays inside its parent directory. Each one wraps the target vector in a
+// fixed prefix and suffix, so the target vector only has to be a single path
+// component. "" is excluded because it names the legacy vector's artifacts.
+func isPathComponent(targetVector string) bool {
+	return targetVector != "" && !strings.ContainsAny(targetVector, "/\x00")
+}
+
+func withoutOverlongNames(names []string) []string {
+	kept := names[:0:0]
+	for _, name := range names {
+		if len(name) <= maxFileNameLen {
+			kept = append(kept, name)
+		}
+	}
+	return kept
+}
+
+// TargetVectorIndexable reports whether an index of indexType can be built
+// for the named vector targetVector: every file and directory the index
+// creates from the name stays inside the shard and is short enough to exist.
+// It does not allocate.
+//
+// It is deliberately looser than schema.ValidateTargetVectorName. A schema can
+// hold names that fail the schema regex but are safe on disk (e.g. "my-vec"),
+// and their indexes keep loading.
+func TargetVectorIndexable(targetVector, indexType string) bool {
+	return isPathComponent(targetVector) && len(targetVector) <= MaxTargetVectorNameLen(indexType)
+}
+
+// MaxTargetVectorNameLen is the longest target vector name, in bytes, whose
+// index files of indexType fit a file name. An unknown type is treated as
+// hnsw, the default.
+func MaxTargetVectorNameLen(indexType string) int {
+	switch indexType {
+	case vectorindex.VectorIndexTypeFLAT:
+		return maxNameLenFlat
+	case vectorindex.VectorIndexTypeDYNAMIC:
+		return maxNameLenDynamic
+	case vectorindex.VectorIndexTypeHFresh:
+		return maxNameLenHFresh
+	default:
+		return maxNameLenHNSW
+	}
+}
+
+var (
+	maxNameLenHNSW    = maxFileNameLen - longestNameOverhead(vectorindex.VectorIndexTypeHNSW)
+	maxNameLenFlat    = maxFileNameLen - longestNameOverhead(vectorindex.VectorIndexTypeFLAT)
+	maxNameLenDynamic = maxFileNameLen - longestNameOverhead(vectorindex.VectorIndexTypeDYNAMIC)
+	maxNameLenHFresh  = maxFileNameLen - longestNameOverhead(vectorindex.VectorIndexTypeHFresh)
+)
+
+// longestNameOverhead is how many bytes the longest file name an index of
+// indexType derives from a target vector adds to the target vector's length.
+// Every such name contains the target vector exactly once.
+func longestNameOverhead(indexType string) int {
+	const probe = "x"
+	overhead := 0
+	for _, name := range indexFileNames(probe, indexType) {
+		overhead = max(overhead, len(name)-len(probe))
+	}
+	return overhead
+}
+
+// indexFileNames lists the file and directory names an index of indexType
+// derives from targetVector, including those nested in its own directory.
+// An unknown type is treated as hnsw, the default.
+func indexFileNames(targetVector, indexType string) []string {
+	indexID := GetVectorsBucketName(targetVector)
+	names := []string{indexID, GetCompressedBucketName(targetVector), indexID + ".queue.d"}
+	hnswNames := []string{
+		GetHNSWCommitLogDirName(targetVector), GetHNSWSnapshotDirName(targetVector),
+		MuveraBucketName(indexID), MVMappingsBucketName(indexID),
+	}
+	switch indexType {
+	case vectorindex.VectorIndexTypeFLAT:
+		return append(names, FlatMetadataFileName(targetVector))
+	case vectorindex.VectorIndexTypeDYNAMIC:
+		return append(append(names, FlatMetadataFileName(targetVector)), hnswNames...)
+	case vectorindex.VectorIndexTypeHFresh:
+		centroidsID := CentroidsID(indexID)
+		return append(names,
+			HFreshDirName(indexID), HFreshPostingsBucketName(indexID), HFreshSharedBucketName(indexID),
+			CompressedBucketNameForID(centroidsID), HNSWCommitLogDirNameForID(centroidsID),
+			centroidsID+".hnsw.snapshot.d",
+		)
+	default:
+		return append(names, hnswNames...)
+	}
+}
+
+// DropTaskAcceptsTargetVector reports whether the drop-vector cleanup task
+// accepts targetVector. It matches the target check in the task payload
+// decoder, which runs at RAFT apply time; a drop must be refused before its
+// marker is applied when the task that finalizes it would be refused.
+func DropTaskAcceptsTargetVector(targetVector string) bool {
+	return targetVector != "" && !strings.ContainsAny(targetVector, `/\`) &&
+		!strings.Contains(targetVector, "..")
+}
+
 func GetHNSWCommitLogDirName(targetVector string) string {
 	if targetVector != "" {
 		return fmt.Sprintf("%s.hnsw.commitlog.d", GetVectorsBucketName(targetVector))
diff --git a/adapters/repos/db/shard_drop_vector_index_helper.go b/adapters/repos/db/shard_drop_vector_index_helper.go
index 5791d85..49219ae 100644
--- a/adapters/repos/db/shard_drop_vector_index_helper.go
+++ b/adapters/repos/db/shard_drop_vector_index_helper.go
@@ -84,6 +84,12 @@ func (s *Shard) clearDroppedVectorDimensions(ctx context.Context, class *models.
 func (h *vectorDropIndexHelper) removeVectorIndexFiles(
 	indexPath, shardName, targetVector string, otherTargetVectors []string,
 ) error {
+	// A named vector called "" would address the legacy vector's files and
+	// dynamic state.
+	if targetVector == "" {
+		return nil
+	}
+
 	lsmDir := filepath.Join(indexPath, shardName, "lsm")
 	shardDir := filepath.Join(indexPath, shardName)

diff --git a/entities/schema/validation.go b/entities/schema/validation.go
index 99a5604..b2724a0 100644
--- a/entities/schema/validation.go
+++ b/entities/schema/validation.go
@@ -16,6 +16,8 @@ import (
 	"regexp"
 	"slices"
 	"strings"
+
+	"github.com/pkg/errors"
 )

 // Canonical suffixes appended to property names to form internal bucket or
@@ -37,6 +39,7 @@ var (
 	validateTenantNameRegex         = regexp.MustCompile(`^` + ShardNameRegexCore + `$`)
 	validatePropertyNameRegex       = regexp.MustCompile(`^` + PropertyNameRegex + `$`)
 	validateNestedPropertyNameRegex = regexp.MustCompile(`^` + NestedPropertyNameRegex + `$`)
+	validateTargetVectorNameRegex   = regexp.MustCompile(`^` + TargetVectorNameRegex + `$`)
 	validateNamespaceNameRegex      = regexp.MustCompile(`^` + NamespaceNameRegexCore + `$`)
 	reservedPropertyNames           = []string{"_additional", "_id", "id"}
 	// reservedPropertyNameSuffixes lists the suffixes a user property may not
@@ -267,6 +270,48 @@ func ValidatePropertyName(name string) (PropertyName, error) {
 	return PropertyName(name), nil
 }

+// ValidateTargetVectorName validates a named-vector name. The name becomes
+// part of on-disk paths (index, commit log and bucket directories) and of
+// GraphQL identifiers, so anything outside the regex must never be stored.
+func ValidateTargetVectorName(targetVector string) error {
+	if len(targetVector) > TargetVectorNameMaxLength {
+		return errors.Errorf("class.VectorConfig target vector name %q is not valid. "+
+			"Target vector name should not be longer than %d characters.",
+			targetVector, TargetVectorNameMaxLength)
+	}
+	if !validateTargetVectorNameRegex.MatchString(targetVector) {
+		return errors.Errorf("class.VectorConfig target vector name %q is not valid, "+
+			"in Weaviate target vector names are restricted to valid GraphQL names, "+
+			"which must be “/%s/”.", targetVector, TargetVectorNameRegex)
+	}
+	return nil
+}
+
+// ValidateTargetVectorVectorizer validates the vectorizer of a named vector,
+// which must be an object naming exactly one module.
+func ValidateTargetVectorVectorizer(vectorizer any) error {
+	modules, ok := vectorizer.(map[string]interface{})
+	if !ok {
+		return errors.Errorf("class.VectorConfig.Vectorizer must be an object, got %T", vectorizer)
+	}
+	if len(modules) != 1 {
+		return errors.Errorf("class.VectorConfig.Vectorizer must consist only 1 configuration, got: %v", len(modules))
+	}
+	return nil
+}
+
+// maxLoggedTargetVectorNameLen bounds a named-vector name in a log line: a
+// stored name that never passed ValidateTargetVectorName has no length limit.
+const maxLoggedTargetVectorNameLen = 64
+
+// TargetVectorNameForLog returns targetVector cut to a bounded length.
+func TargetVectorNameForLog(targetVector string) string {
+	if len(targetVector) <= maxLoggedTargetVectorNameLen {
+		return targetVector
+	}
+	return targetVector[:maxLoggedTargetVectorNameLen] + "..."
+}
+
 // ValidateNestedPropertyName validates that this string is a valid nested property name
 func ValidateNestedPropertyName(name, prefix string) error {
 	if !validateNestedPropertyNameRegex.MatchString(name) {
diff --git a/usecases/schema/class.go b/usecases/schema/class.go
index e993f5c..0ab0fad 100644
--- a/usecases/schema/class.go
+++ b/usecases/schema/class.go
@@ -30,6 +30,7 @@ import (
 	"github.com/weaviate/weaviate/entities/vectorindex/hnsw"
 	"golang.org/x/text/unicode/norm"

+	"github.com/weaviate/weaviate/adapters/repos/db/helpers"
 	"github.com/weaviate/weaviate/adapters/repos/db/inverted/stopwords"
 	"github.com/weaviate/weaviate/adapters/repos/db/ttl"
 	command "github.com/weaviate/weaviate/cluster/proto/api"
@@ -1489,6 +1490,10 @@ func (h *Handler) validateVectorSettings(class *models.Class) error {
 // unrelated edits. Per-type correctness (async-indexing for dynamic,
 // vectorizer compatibility, etc.) always runs.
 func (h *Handler) validateVectorSettingsAgainst(class, initial *models.Class) error {
+	if err := h.validateNewTargetVectors(class, initial); err != nil {
+		return err
+	}
+
 	if modelsext.ClassHasLegacyVectorIndex(class) {
 		typeUnchanged := initial != nil && initial.VectorIndexType == class.VectorIndexType
 		if err := h.validateVectorIndexTypeBasic(class.VectorIndexType); err != nil {
@@ -1566,6 +1571,54 @@ func (h *Handler) validateVectorSettingsAgainst(class, initial *models.Class) er
 	return nil
 }

+// validateNewTargetVectors checks each named vector the schema does not store
+// yet. Its name must be valid and short enough for its index's file names,
+// and its vectorizer must be exactly one module. A stored invalid name is
+// accepted, after confirming it with the leader, so its class can still be
+// updated.
+func (h *Handler) validateNewTargetVectors(class, initial *models.Class) error {
+	var stored []string
+	for targetVector, cfg := range class.VectorConfig {
+		if initial != nil {
+			if _, ok := initial.VectorConfig[targetVector]; ok {
+				if schema.ValidateTargetVectorName(targetVector) != nil {
+					stored = append(stored, targetVector)
+				}
+				continue
+			}
+		}
+		if err := schema.ValidateTargetVectorName(targetVector); err != nil {
+			return err
+		}
+		if maxLen := helpers.MaxTargetVectorNameLen(cfg.VectorIndexType); len(targetVector) > maxLen {
+			return fmt.Errorf("class.VectorConfig target vector name %q is not valid. "+
+				"Target vector name should not be longer than %d characters for vector index type %q",
+				targetVector, maxLen, cfg.VectorIndexType)
+		}
+		if err := schema.ValidateTargetVectorVectorizer(cfg.Vectorizer); err != nil {
+			return err
+		}
+	}
+	if len(stored) == 0 {
+		return nil
+	}
+
+	vclasses, err := h.schemaManager.QueryReadOnlyClasses(class.Class)
+	if err != nil {
+		return fmt.Errorf("confirm stored named vectors against the schema leader: %w", err)
+	}
+	var leaderVectorConfig map[string]models.VectorConfig
+	if vcls, ok := vclasses[class.Class]; ok && vcls.Class != nil {
+		leaderVectorConfig = vcls.VectorConfig
+	}
+	for _, targetVector := range stored {
+		if _, ok := leaderVectorConfig[targetVector]; !ok {
+			return schema.ValidateTargetVectorName(targetVector)
+		}
+	}
+	return nil
+}
+
 // parseLegacyVectorIndexConfig returns the typed VectorIndexConfig for
 // the legacy single-vector class, parsing the raw map form on demand.
 // Returns nil (without error) when the class carries no legacy config.
diff --git a/usecases/schema/property.go b/usecases/schema/property.go
index 0e3d92e..9737964 100644
--- a/usecases/schema/property.go
+++ b/usecases/schema/property.go
@@ -18,6 +18,7 @@ import (
 	"os"
 	"strings"

+	"github.com/weaviate/weaviate/adapters/repos/db/helpers"
 	command "github.com/weaviate/weaviate/cluster/proto/api"
 	clusterSchema "github.com/weaviate/weaviate/cluster/schema"
 	entcfg "github.com/weaviate/weaviate/entities/config"
@@ -297,6 +298,13 @@ func (h *Handler) DeleteClassVectorIndex(ctx context.Context, principal *models.
 		return fmt.Errorf("%w: vector index %q not found in class %q", ErrNotFound, vectorIndexName, className)
 	}

+	// The cleanup task that finalizes a drop refuses such a name; applying the
+	// marker anyway would leave a drop that can never complete.
+	if !helpers.DropTaskAcceptsTargetVector(vectorIndexName) {
+		return fmt.Errorf("%w: vector index %q cannot be dropped because the drop cleanup does not support its name; delete the collection to remove it",
+			ErrValidation, vectorIndexName)
+	}
+
 	if modelsext.IsVectorIndexDropped(cfg) {
 		// Marker already set: handle a re-issued drop (no-op while the cleanup is in
 		// flight, re-enqueue if it failed) rather than a blanket no-op, so a
```
