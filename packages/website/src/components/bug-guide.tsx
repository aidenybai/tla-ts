import { Prompt } from "@/components/prompt";
import { Link } from "@/components/ui/link";

export const BugGuide = () => (
  <div className="flex flex-col gap-3">
    <Prompt text="Read https://tla-ts.com/bugs.md, then help me find, audit or submit a bug." />
    <p className="text-sm text-muted-foreground">
      Paste this into your coding agent, or <Link href="/bugs.md">read the instructions</Link>.
    </p>
  </div>
);
