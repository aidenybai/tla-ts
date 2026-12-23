import { BugMap } from "@/components/bug-map";
import { previews } from "virtual:bug-map";

const projectCount = new Set(previews.map((bug) => bug.project)).size;

export const TourBugs = () => (
  <div className="flex size-full flex-col gap-2 pt-8 short:pt-4">
    <div className="flex flex-col items-center gap-2 px-6 text-center">
      <p className="text-4xl text-foreground">
        {previews.length.toLocaleString("en-US")} bugs found
      </p>
      <p className="text-lg text-pretty text-muted-foreground">
        TLA-ts found them in {projectCount} JavaScript and TypeScript projects.
      </p>
    </div>
    <div aria-live="off" className="flex min-h-0 flex-1 flex-col font-sans text-sm">
      <BugMap />
    </div>
  </div>
);
