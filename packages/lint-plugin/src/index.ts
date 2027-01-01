import { definePlugin } from "vite-plus/lint/plugins";
import { booleanPrefix } from "./boolean-prefix";
import { noAbbreviations } from "./no-abbreviations";
import { noAliasImports } from "./no-alias-imports";
import { noBareCatch } from "./no-bare-catch";
import { noBoxedLet } from "./no-boxed-let";
import { noCaches } from "./no-caches";
import { noChainRecursion } from "./no-chain-recursion";
import { noCharSplits } from "./no-char-splits";
import { noComments } from "./no-comments";
import { noContextSpread } from "./no-context-spread";
import { noDestructuring } from "./no-destructuring";
import { noDirectSpawns } from "./no-direct-spawns";
import { noDomainScans } from "./no-domain-scans";
import { noForwardingModules } from "./no-forwarding-modules";
import { noFsImport } from "./no-fs-import";
import { noGeneratedDestructuring } from "./no-generated-destructuring";
import { noIdentifierAliases } from "./no-identifier-aliases";
import { noInlineExportedTypes } from "./no-inline-exported-types";
import { noInlineIntl } from "./no-inline-intl";
import { noJoinedKeys } from "./no-joined-keys";
import { noJsonClones } from "./no-json-clones";
import { noLeftoverDirectories } from "./no-leftover-directories";
import { noLoopFinds } from "./no-loop-finds";
import { noLoopRegexps } from "./no-loop-regexps";
import { noLoopSpreads } from "./no-loop-spreads";
import { noMapFilterPasses } from "./no-map-filter-passes";
import { noMessageMatching } from "./no-message-matching";
import { noMocks } from "./no-mocks";
import { noModuleState } from "./no-module-state";
import { noNestedTypes } from "./no-nested-types";
import { noNewerNodeApis } from "./no-newer-node-apis";
import { noNondeterministicTests } from "./no-nondeterministic-tests";
import { noOptionalClosures } from "./no-optional-closures";
import { noPassthroughFunctions } from "./no-passthrough-functions";
import { noPositionalFlags } from "./no-positional-flags";
import { noPropertyDeletes } from "./no-property-deletes";
import { noQueueShifts } from "./no-queue-shifts";
import { noReduceSpreads } from "./no-reduce-spreads";
import { noReplacementStrings } from "./no-replacement-strings";
import { noSingleUseVariables } from "./no-single-use-variables";
import { noSortForExtremes } from "./no-sort-for-extremes";
import { noThrowClosures } from "./no-throw-closures";
import { noThrowHelpers } from "./no-throw-helpers";
import { noTimeouts } from "./no-timeouts";
import { noUnguardedTransforms } from "./no-unguarded-transforms";
import { noUnnamedErrors } from "./no-unnamed-errors";
import { noUnpassedParameters } from "./no-unpassed-parameters";
import { noWholeEnv } from "./no-whole-env";
import { preferArrowFunctions } from "./prefer-arrow-functions";
import { preferBitsets } from "./prefer-bitsets";
import { preferCn } from "./prefer-cn";
import { preferTypedArrays } from "./prefer-typed-arrays";
import { requireParentNodes } from "./require-parent-nodes";

export default definePlugin({
  meta: { name: "tla-ts" },
  rules: {
    "boolean-prefix": booleanPrefix,
    "no-abbreviations": noAbbreviations,
    "no-alias-imports": noAliasImports,
    "no-bare-catch": noBareCatch,
    "no-boxed-let": noBoxedLet,
    "no-caches": noCaches,
    "no-chain-recursion": noChainRecursion,
    "no-char-splits": noCharSplits,
    "no-comments": noComments,
    "no-context-spread": noContextSpread,
    "no-destructuring": noDestructuring,
    "no-direct-spawns": noDirectSpawns,
    "no-domain-scans": noDomainScans,
    "no-forwarding-modules": noForwardingModules,
    "no-fs-import": noFsImport,
    "no-generated-destructuring": noGeneratedDestructuring,
    "no-identifier-aliases": noIdentifierAliases,
    "no-inline-exported-types": noInlineExportedTypes,
    "no-inline-intl": noInlineIntl,
    "no-joined-keys": noJoinedKeys,
    "no-json-clones": noJsonClones,
    "no-leftover-directories": noLeftoverDirectories,
    "no-loop-finds": noLoopFinds,
    "no-loop-regexps": noLoopRegexps,
    "no-loop-spreads": noLoopSpreads,
    "no-map-filter-passes": noMapFilterPasses,
    "no-message-matching": noMessageMatching,
    "no-mocks": noMocks,
    "no-module-state": noModuleState,
    "no-nested-types": noNestedTypes,
    "no-newer-node-apis": noNewerNodeApis,
    "no-nondeterministic-tests": noNondeterministicTests,
    "no-optional-closures": noOptionalClosures,
    "no-passthrough-functions": noPassthroughFunctions,
    "no-positional-flags": noPositionalFlags,
    "no-property-deletes": noPropertyDeletes,
    "no-queue-shifts": noQueueShifts,
    "no-reduce-spreads": noReduceSpreads,
    "no-replacement-strings": noReplacementStrings,
    "no-single-use-variables": noSingleUseVariables,
    "no-sort-for-extremes": noSortForExtremes,
    "no-throw-closures": noThrowClosures,
    "no-throw-helpers": noThrowHelpers,
    "no-timeouts": noTimeouts,
    "no-unguarded-transforms": noUnguardedTransforms,
    "no-unnamed-errors": noUnnamedErrors,
    "no-unpassed-parameters": noUnpassedParameters,
    "no-whole-env": noWholeEnv,
    "prefer-arrow-functions": preferArrowFunctions,
    "prefer-bitsets": preferBitsets,
    "prefer-cn": preferCn,
    "prefer-typed-arrays": preferTypedArrays,
    "require-parent-nodes": requireParentNodes,
  },
});
