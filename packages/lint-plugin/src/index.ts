import { definePlugin } from "vite-plus/lint/plugins";
import { booleanPrefix } from "./boolean-prefix";
import { noAbbreviations } from "./no-abbreviations";
import { noAliasImports } from "./no-alias-imports";
import { noBoxedLet } from "./no-boxed-let";
import { noCaches } from "./no-caches";
import { noCharSplits } from "./no-char-splits";
import { noComments } from "./no-comments";
import { noDestructuring } from "./no-destructuring";
import { noDomainScans } from "./no-domain-scans";
import { noForwardingModules } from "./no-forwarding-modules";
import { noFsImport } from "./no-fs-import";
import { noGeneratedDestructuring } from "./no-generated-destructuring";
import { noIdentifierAliases } from "./no-identifier-aliases";
import { noInlineExportedTypes } from "./no-inline-exported-types";
import { noInlineIntl } from "./no-inline-intl";
import { noJoinedKeys } from "./no-joined-keys";
import { noJsonClones } from "./no-json-clones";
import { noLoopFinds } from "./no-loop-finds";
import { noLoopRegexps } from "./no-loop-regexps";
import { noLoopSpreads } from "./no-loop-spreads";
import { noMapFilterPasses } from "./no-map-filter-passes";
import { noMocks } from "./no-mocks";
import { noModuleState } from "./no-module-state";
import { noNestedTypes } from "./no-nested-types";
import { noNondeterministicTests } from "./no-nondeterministic-tests";
import { noOptionalClosures } from "./no-optional-closures";
import { noPassthroughFunctions } from "./no-passthrough-functions";
import { noPropertyDeletes } from "./no-property-deletes";
import { noQueueShifts } from "./no-queue-shifts";
import { noReduceSpreads } from "./no-reduce-spreads";
import { noSingleUseVariables } from "./no-single-use-variables";
import { noSortForExtremes } from "./no-sort-for-extremes";
import { noThrowClosures } from "./no-throw-closures";
import { noThrowHelpers } from "./no-throw-helpers";
import { noTimeouts } from "./no-timeouts";
import { noUnguardedTransforms } from "./no-unguarded-transforms";
import { noUnnamedErrors } from "./no-unnamed-errors";
import { noUnpassedParameters } from "./no-unpassed-parameters";
import { preferArrowFunctions } from "./prefer-arrow-functions";
import { preferBitsets } from "./prefer-bitsets";
import { preferCn } from "./prefer-cn";
import { preferTypedArrays } from "./prefer-typed-arrays";

export default definePlugin({
  meta: { name: "tla-ts" },
  rules: {
    "boolean-prefix": booleanPrefix,
    "no-abbreviations": noAbbreviations,
    "no-alias-imports": noAliasImports,
    "no-boxed-let": noBoxedLet,
    "no-caches": noCaches,
    "no-char-splits": noCharSplits,
    "no-comments": noComments,
    "no-destructuring": noDestructuring,
    "no-domain-scans": noDomainScans,
    "no-forwarding-modules": noForwardingModules,
    "no-fs-import": noFsImport,
    "no-generated-destructuring": noGeneratedDestructuring,
    "no-identifier-aliases": noIdentifierAliases,
    "no-inline-exported-types": noInlineExportedTypes,
    "no-inline-intl": noInlineIntl,
    "no-joined-keys": noJoinedKeys,
    "no-json-clones": noJsonClones,
    "no-loop-finds": noLoopFinds,
    "no-loop-regexps": noLoopRegexps,
    "no-loop-spreads": noLoopSpreads,
    "no-map-filter-passes": noMapFilterPasses,
    "no-mocks": noMocks,
    "no-module-state": noModuleState,
    "no-nested-types": noNestedTypes,
    "no-nondeterministic-tests": noNondeterministicTests,
    "no-optional-closures": noOptionalClosures,
    "no-passthrough-functions": noPassthroughFunctions,
    "no-property-deletes": noPropertyDeletes,
    "no-queue-shifts": noQueueShifts,
    "no-reduce-spreads": noReduceSpreads,
    "no-single-use-variables": noSingleUseVariables,
    "no-sort-for-extremes": noSortForExtremes,
    "no-throw-closures": noThrowClosures,
    "no-throw-helpers": noThrowHelpers,
    "no-timeouts": noTimeouts,
    "no-unguarded-transforms": noUnguardedTransforms,
    "no-unnamed-errors": noUnnamedErrors,
    "no-unpassed-parameters": noUnpassedParameters,
    "prefer-arrow-functions": preferArrowFunctions,
    "prefer-bitsets": preferBitsets,
    "prefer-cn": preferCn,
    "prefer-typed-arrays": preferTypedArrays,
  },
});
