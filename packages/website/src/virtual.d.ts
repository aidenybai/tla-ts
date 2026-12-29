declare module "virtual:site-data" {
  export const bugsHead: Pick<import("@/lib/site-data").Chapter, "title" | "summary">;
  export const featuredBugs: import("@/lib/site-data").BugListing[];
  export const npmHighlights: import("@/lib/site-data").BugListing[];
  export const npmBugCount: number;
  export const examples: import("@/lib/site-data").CompiledExample[];
  export const benchmarks: import("@/lib/site-data").Benchmark[];
  export const prompt: string;
  export const install: import("@/lib/site-data").Source;
  export const reference: import("@/lib/site-data").ContentSection[];
  export const snippets: Record<string, import("@/lib/site-data").Source>;
}

declare module "virtual:docs" {
  export const chapters: Record<string, import("@/lib/site-data").Chapter>;
}

declare module "virtual:changelog" {
  export const releases: import("@/lib/changelog").Release[];
}

declare module "virtual:bug-map" {
  export const previews: import("@/lib/site-data").BugPreview[];
  export const bugPoints: import("../scripts/bug-embeddings").BugPoint[];
}

declare module "virtual:bugs" {
  export const archived: import("@/lib/site-data").BugListing[];
  export const listings: import("@/lib/site-data").BugListing[];
}

declare module "virtual:initial-compilation" {
  const compilation: import("@/lib/compilation").Precompiled;
  export default compilation;
}

declare module "virtual:compilations" {
  export const compilations: Record<string, () => Promise<import("@/lib/compilation").Precompiled>>;
}

declare module "virtual:example-runs" {
  export const exampleRuns: Record<string, () => Promise<import("@/lib/run-check").RunResult>>;
}

declare module "virtual:outlines" {
  const outlines: Record<string, string>;
  export default outlines;
}

declare module "virtual:typescript-libraries" {
  const libraries: ReadonlyMap<string, string>;
  export default libraries;
}

declare module "virtual:package-files" {
  const files: ReadonlyMap<string, string>;
  export default files;
}
