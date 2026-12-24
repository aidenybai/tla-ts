import { useState } from "react";
import { Prompt } from "@/components/prompt";
import { Link } from "@/components/ui/link";
import { ToggleGroup } from "@/components/ui/toggle-group";

const GUIDE_URL = "https://tla-ts.com/bugs.md";

const TASKS = [
  { label: "Find", prompt: `Read ${GUIDE_URL}, then find a bug in an npm package with me.` },
  { label: "Audit", prompt: `Read ${GUIDE_URL}, then audit a bug in the index with me.` },
  { label: "Submit", prompt: `Read ${GUIDE_URL}, then submit the bug I found.` },
];

export const BugGuide = () => {
  const [prompt, setPrompt] = useState(TASKS[0].prompt);
  return (
    <div className="flex flex-col gap-3">
      <ToggleGroup.Root
        label="What your agent should do"
        variant="pill"
        value={prompt}
        onValueChange={setPrompt}
      >
        {TASKS.map((task) => (
          <ToggleGroup.Item key={task.label} value={task.prompt}>
            {task.label}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
      <Prompt text={prompt} />
      <p className="text-sm text-muted-foreground">
        Paste this into your coding agent, or <Link href="/bugs.md">read the instructions</Link>.
      </p>
    </div>
  );
};
