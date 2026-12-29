export const DOCS_ROUTE = "/docs";
export const CHANGELOG_SLUG = "changelog";

interface DocsGroup {
  title: string;
  slugs: string[];
}

export const DOCS_GROUPS: DocsGroup[] = [
  { title: "Start here", slugs: ["introduction", "installation", "quickstart", "concepts"] },
  {
    title: "Checking TypeScript",
    slugs: [
      "state-and-actions",
      "invariants",
      "types-and-bounds",
      "temporal-properties",
      "reading-a-failure",
      "separate-models",
      "limits",
    ],
  },
  { title: "TLA+", slugs: ["checking-tla", "proving", "tlc-compatibility"] },
  { title: "Guides", slugs: ["coding-agents", "finding-a-race", "continuous-integration"] },
  { title: "Reference", slugs: ["cli", "api", "errors", "glossary"] },
  { title: "Project", slugs: ["how-it-works", "benchmarks", "contributing", CHANGELOG_SLUG] },
];

export const DOCS_SLUGS = DOCS_GROUPS.flatMap((group) => group.slugs);

export const getDocsSlug = (route: string) =>
  route === DOCS_ROUTE ? DOCS_SLUGS[0] : route.slice(DOCS_ROUTE.length + 1);

export const getDocsRoute = (slug: string) =>
  slug === DOCS_SLUGS[0] ? DOCS_ROUTE : `${DOCS_ROUTE}/${slug}`;
