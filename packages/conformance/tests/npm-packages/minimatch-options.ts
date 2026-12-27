import "#fixed-host";
import {
  braceExpand,
  defaults,
  escape,
  filter,
  GLOBSTAR,
  match,
  Minimatch,
  minimatch,
  type MinimatchOptions,
  sep,
  unescape,
} from "minimatch";

type Case = readonly [
  path: string,
  pattern: string,
  isMatched: boolean,
  options?: MinimatchOptions,
];

const CASES: readonly Case[] = [
  ["b/.a.js", "b/*", true, { dot: true }],
  [".b/c/a", "**/a", true, { dot: true }],
  ["b/..", "b/*", false, { dot: true }],
  ["b/.", "b/**", false, { dot: true }],
  ["A.JS", "*.js", true, { nocase: true }],
  ["A.JS", "a.js", true, { nocase: true }],
  ["A.JS", "a.js", false, { nocase: true, nocaseMagicOnly: true }],
  ["b/c/a.js", "*.js", true, { matchBase: true }],
  ["b/c/a.js", "**/a.js", false, { noglobstar: true }],
  ["b/a.js", "**/a.js", true, { noglobstar: true }],
  ["{a,b}", "{a,b}", true, { nobrace: true }],
  ["a", "{a,b}", false, { nobrace: true }],
  ["#a", "#a", false],
  ["#a", "#a", true, { nocomment: true }],
  ["#a", "\\#a", true],
  ["!a", "!a", true, { nonegate: true }],
  ["", "", true],
  ["1", "{1..99999999999999999999}", true, { braceExpandMax: 3 }],
  ["a", "", false],
  ["/", "/", true],
  ["aab", "+(a|b)", true],
  ["", "+(a|b)", false],
  ["abc", "a@(b|x)c", true],
  ["ac", "a?(b)c", true],
  ["abbc", "a*(b)c", true],
  ["a.ts", "!(*.js)", true, { nonegate: true }],
  ["a.js", "!(*.js)", false, { nonegate: true }],
  ["a.b.js", "a.!(b)*.js", true],
  ["ab", "a!(b)", false],
  ["a.js", "+(a).js", false, { noext: true }],
  ["+(a).js", "+(a).js", true, { noext: true }],
  ["a+(b|c", "a+(b|c", true],
  ["a|b", "a|b", true],
  ["a", "+(a|+(b))", true],
  ["a1", "[[:alpha:]][[:digit:]]", true],
  ["é", "[[:alpha:]]", true],
  ["_", "[[:word:]]", true],
  ["-", "[a-]", true],
  ["b", "[a-c]", true],
  ["b", "[^a-c]", false],
  ["b", "[c-a]", false],
  ["]", "[]]", true],
  ["[a", "[a", true],
  ["\\", "[\\\\]", true],
  ["a*b", "a\\*b", true],
  ["axb", "a\\*b", false],
  ["a//b", "a/b", true],
  ["a//b", "a//b", true, { preserveMultipleSlashes: true }],
  ["a/b", "a//b", false, { preserveMultipleSlashes: true }],
  ["a/b", "a/b/c", true, { partial: true }],
  ["a/x", "a/b/c", false, { partial: true }],
  ["a", "**/b/c", true, { partial: true }],
  ["a\\b", "a/b", true, { platform: "win32" }],
  ["a\\b", "a/b", false, { platform: "linux" }],
  ["C:\\a", "c:/a", true, { platform: "win32" }],
  ["//?/C:/a", "c:/a", true, { platform: "win32" }],
  ["//host/share/a", "//host/share/*", true, { platform: "win32" }],
  [
    "//HOST/share/a",
    "//host/share/*",
    true,
    { platform: "win32", nocase: true, windowsNoMagicRoot: true },
  ],
  ["a/b", "a\\b", true, { windowsPathsNoEscape: true }],
  ["a/b", "a\\b", true, { allowWindowsEscape: false }],
  ["a/x/b/y/c", "a/**/b/**/c", true],
  ["a/x/b/y/d", "a/**/b/**/c", false],
  ["a/x/b/y/c", "a/**/b/**/c", false, { maxGlobstarRecursion: 0 }],
  ["a/b/c/d", "**/**/d", true],
  ["a/b", "a/b/**/..", false],
  ["ab", "**b", true],
  ["a/b/", "a/*/", true],
  ["a/b", "a/*/", false],
  ["\u00e9", "e\u0301", true, { normalize: true }],
  ["\u00e9", "e\u0301", false],
  ["a", "a/.", false],
  ["a/c/../b", "a/b", false, { optimizationLevel: 0 }],
  ["a/b/..", "a", false],
  ["./a", "./*", true],
  ["b", "a/../b", true],
  ["c", "a/b/../../c", true],
  ["../a", "../*", true],
  ["a/b", "a/*/../b", false, { optimizationLevel: 0 }],
  ["a/b", "a/b/**/", false],
  ["a/b/", "a/**/", true],
  ["a//b", "a//b", true],
  ["//a", "//a", true],
  ["/a", "//a", false, { preserveMultipleSlashes: true }],
  ["/a", "/*", true],
  ["/", "a/b", true, { partial: true }],
  ["a/b/c/a", "a/**/a", true],
  ["a/a", "a/**/a/**/a", false],
  ["a/.x/a", "a/**/a", false],
  ["a/.x/a", "a/**/a", true, { dot: true }],
  ["a/x/.y/b/c", "a/**/b/**/c", false],
  ["#a", "#a", false, { flipNegate: true }],
  ["a.js", "!a.js", true, { flipNegate: true }],
  ["b/a.js", "a.js", true, { matchBase: true }],
  ["b/a.js/", "*.js", true, { matchBase: true }],
  ["b/a.js", "{a,b}.js", true, { matchBase: true }],
  ["?()", "?()", true],
  ["a[", "a[", true],
  ["\\", "\\\\", true],
  ["a", "+(", false],
  ["+(", "+(", true],
  ["//?/UNC/host/share/a", "//host/share/a", true, { platform: "win32" }],
  ["//host/share/a", "//?/UNC/host/share/a", true, { platform: "win32" }],
  ["C:/a", "//?/C:/*", true, { platform: "win32" }],
  ["//./C:/a", "//./C:/a", true, { platform: "win32" }],
  ["D:/a", "C:/*", false, { platform: "win32" }],
  ["C:/x/a", "C:/**/a", true, { platform: "win32" }],
  ["a\\b/c", "a/*/c", true, { platform: "win32" }],
  ["b\\a.js", "*.js", true, { platform: "win32", matchBase: true }],
  ["!a", "@(!)a", true, { windowsPathsNoEscape: true }],
  ["a", "a", true, { platform: "darwin" }],
  ["a", "a", true, { platform: "cygwin", maxGlobstarRecursion: Infinity }],
  ["a", "a", true, { nocase: false, normalize: undefined, optimizationLevel: undefined }],
  ["a", "a", true, { braceExpandMax: undefined, maxGlobstarRecursion: undefined }],
  ["a\\", "a\\", true],
  ["x\\y/a.min.js", "**/*.min.js", true, { platform: "win32" }],
  ["x\\.y/a.min.js", "**/*.min.js", false, { platform: "win32" }],
  ["x\\y//a.min.js", "**/*.min.js", true, { platform: "win32", optimizationLevel: 2 }],
  ["//?/a", "//?/a", true, { platform: "win32" }],
  ["C:/a/b", "c:/a/*", true, { platform: "win32", windowsNoMagicRoot: true }],
  ["//./C:/a", "//./C:/*", true, { platform: "win32", optimizationLevel: 2 }],
  ["//?/UNC/host/share/a", "//h*/share/a", true, { platform: "win32" }],
  ["a/x/b", "a/**/**/b", true, { optimizationLevel: 0 }],
  ["", "a/..", true],
  ["b/a.js//", "*.js", true, { matchBase: true }],
  ["b/a.js", "a*.js", true, { matchBase: true, partial: true }],
  ["a/.b/x.min.js", "**/*.min.js", false],
  ["x/a/y", "**/a/**", true],
  ["x/b/y", "**/a/**", false],
  ["x/.a/y", "**/a/**", false],
  ["ab/x", "a*/**", true],
  ["b/x", "a*/**", false],
  ["ab/.x", "a*/**", false],
  ["x/b", "a/../**/b", true],
  ["a/x/b/cd/", "a/**/b/c*", true],
  ["a/x/y/", "a/**/b/c*", false],
  ["a/x/", "a/**/b/c*", true, { partial: true }],
  ["a/x", "a/**/b/**/c", true, { partial: true }],
  ["a/b/.x/c", "a/**/b/**/c", false],
  ["x.ts", "!**/*.js", false, { flipNegate: true }],
  ["x.js", "!**/*.js", true, { flipNegate: true }],
];

const RESOLVED: readonly (readonly [path: string, pattern: string, isMatched: boolean])[] = [
  ["a/./b", "a/b", true],
  ["a//b", "a/b", true],
  ["a/c/../b", "a/b", true],
  ["a/c/../b", "*/b", true],
  ["a/c/../b", "**/b", true],
  ["a/.x/../b", "**/b", true],
  ["a/c/../b", "a/c/b", false],
  ["a/b/..", "*", true],
  ["./a", "a", false],
  ["./a", "./a", true],
  ["../a", "*/a", false],
  ["a/b/", "a/*", true],
  ["a/b", "a/./b", true],
  ["a/b", "a//b", true],
  ["a/b", "a/c/../b", true],
  ["a/b", "./a/b", false],
  ["a/b", "a/**/**/b", true],
  ["a/x/b/c", "a/**/../b/c", true],
  ["a/x/y/b", "a/**/y/../b", true],
  ["a/x/b", "a/**/x/../*/b", true],
  ["a/b", "**/../a/b", true],
  ["b/d", "{a,b}/{c,d}", true],
  ["a/b/c", "{a/*/c,a/b/c}", true],
  ["a/x/c", "{a/**/c,a/*/c}", true],
  ["a/x/c", "{a/**/c,a/x/c,a/.x/c}", true],
  ["a/.x/c", "{a/**/c,a/x/c,a/.x/c}", true],
  ["a/b/c/d/e", "a/**/c/**/e", true],
  ["a/b/c/d/e", "**/b/**/d/**", true],
  ["a/b/c/d/e", "**/d/**/b/**", false],
  ["x.min.js", "**/*.min.js", true],
  ["a/x.js", "**/*.min.js", false],
  ["a/b.js", "*/*.js", true],
  ["a/b/x.js", "*/*.js", false],
  ["src/a/b.ts", "src/**/*.ts", true],
  ["src/.a/b.ts", "src/**/*.ts", false],
  ["lib/a/b.ts", "src/**/*.ts", false],
  ["node_modules/a/b", "node_modules/**", true],
  ["node_modules", "node_modules/**", false],
  ["a", "a/", false],
  ["..", "*", false],
  [".", "*", false],
  ["x/../a/y", "**/a/**", true],
  ["//h/s/a", "//h/s/a", true],
  ["./", "./", true],
  ["", "a/..", true],
  ["x/b", "a/../**/b", false],
  ["./x/b", "a/../**/b", true],
  ["a/x/d", "{a/**/c,a/**/d}", true],
];

const isRefused = (pattern: unknown, options?: MinimatchOptions) => {
  try {
    Reflect.construct(Minimatch, [pattern, options]);
    return false;
  } catch (error) {
    return error instanceof TypeError || error instanceof RangeError;
  }
};

const checkHelpers = () =>
  braceExpand("a{b,c}{1..3}").join() === "ab1,ab2,ab3,ac1,ac2,ac3" &&
  braceExpand("{1..9}", { braceExpandMax: 2 }).length === 2 &&
  braceExpand("{a,b}", { nobrace: true }).join() === "{a,b}" &&
  match(["b"], "a*").length === 0 &&
  match(["b"], "a*", { nonull: true }).join() === "a*" &&
  ["a*[b]?", "(x)", "{y}", "a\\b"].every((text) => unescape(escape(text)) === text) &&
  unescape(escape("a*[b]", { windowsPathsNoEscape: true }), { windowsPathsNoEscape: true }) ===
    "a*[b]" &&
  escape("{a}", { magicalBraces: true }) === "\\{a\\}" &&
  unescape("\\{a\\}", { magicalBraces: false }) === "\\{a\\}" &&
  minimatch("a*[b]?", escape("a*[b]?")) &&
  escape("#a") === "\\#a" &&
  escape("!a") === "\\!a" &&
  escape("#a", { windowsPathsNoEscape: true }) === "[#]a" &&
  escape("!{a}", { windowsPathsNoEscape: true, magicalBraces: true }) === "@(!)[{]a[}]" &&
  unescape("@(!)[*]", { windowsPathsNoEscape: true }) === "!*" &&
  unescape("[{][*]", { windowsPathsNoEscape: true, magicalBraces: false }) === "[{]*" &&
  isRefused(1) &&
  isRefused("+(a)".repeat(2_000)) &&
  isRefused("**/../a/b/".repeat(8), { optimizationLevel: 2, braceExpandMax: 4 }) &&
  isRefused("a".repeat(65_537)) &&
  sep === "/" &&
  minimatch.sep === sep &&
  minimatch.GLOBSTAR === GLOBSTAR;

const checkClass = () => {
  const glob = new Minimatch("{a,b/**}");
  const comment = new Minimatch("#a");
  return (
    glob.hasMagic() &&
    !new Minimatch("a/b").hasMagic() &&
    new Minimatch("{a,b}", { magicalBraces: true }).hasMagic() &&
    !new Minimatch("{a,b}").hasMagic() &&
    glob.set[1][1] === GLOBSTAR &&
    glob.globSet.join() === "a,b/**" &&
    glob.globParts.length === 2 &&
    glob.braceExpand().length === 2 &&
    glob.parse("") === "" &&
    comment.comment &&
    !comment.match("#a") &&
    new (Minimatch.defaults({ dot: true }))("b/*").match("b/.a") &&
    new Minimatch("").empty &&
    new Minimatch("!a").negate
  );
};

const checkDefaults = () => {
  const dotted = defaults({ dot: true });
  const Dotted = dotted.Minimatch;
  return (
    dotted("b/.a", "b/*") &&
    dotted.filter("b/*")("b/.a") &&
    dotted.match(["b/.a"], "b/*").length === 1 &&
    dotted.braceExpand("{a,b}").length === 2 &&
    dotted.defaults({ nocase: true })("B/.A", "b/*") &&
    dotted.escape("*") === "\\*" &&
    dotted.unescape("\\*") === "*" &&
    new Dotted("b/*").match("b/.a") &&
    new (Dotted.defaults({ nocase: true }))("b/*").match("B/.A") &&
    defaults({}) === minimatch
  );
};

const areFeaturesRight = () =>
  CASES.every((row) => minimatch(row[0], row[1], row[3]) === row[2]) &&
  RESOLVED.every((row) => minimatch(row[0], row[1], { optimizationLevel: 2 }) === row[2]) &&
  checkHelpers() &&
  checkClass() &&
  checkDefaults();

const forgetPath = () => minimatch("x/y", "x/?");

let runCount = 0;
let isFeatureRight = areFeaturesRight();
forgetPath();

export const readFeatures = () => {
  if (runCount === 2) return;
  isFeatureRight = areFeaturesRight();
  runCount += 1;
  forgetPath();
};

export const isFeatureKept = () => isFeatureRight;

export const isRunCountBounded = () => runCount <= 2;
