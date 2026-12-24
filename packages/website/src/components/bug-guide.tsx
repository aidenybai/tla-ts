import { useState } from "react";
import { cn } from "cn";
import { Prompt } from "@/components/prompt";
import { Link } from "@/components/ui/link";
import { ToggleGroup } from "@/components/ui/toggle-group";

const GUIDE_URL = "https://tla-ts.com/bugs.md";

const TASKS = [
  {
    label: "Find",
    prompt: `Read ${GUIDE_URL}, then find a bug in an npm package with me.`,
    steps: [
      "Name a package, or let your agent suggest one.",
      "Your agent takes a rule from the package’s docs and checks its code with TLA-ts.",
      "If the rule breaks, your agent confirms the bug in Node and writes a patch.",
    ],
  },
  {
    label: "Audit",
    prompt: `Read ${GUIDE_URL}, then audit a bug in the index with me.`,
    steps: [
      "Pick a bug from the list below.",
      "Your agent checks its rule against the package’s docs, then reruns the model with and without the patch.",
      "If the report is wrong or the bug is already fixed, your agent sends a correction.",
    ],
  },
  {
    label: "Submit",
    prompt: `Read ${GUIDE_URL}, then submit the bug I found.`,
    steps: [
      "Your agent adds the model, the failing steps and the patch to the TLA-ts repository.",
      "It checks that the model fails without the patch and passes with it.",
      "You review the report, and your agent opens a pull request.",
    ],
  },
];

export const BugGuide = () => {
  const [label, setLabel] = useState(TASKS[0].label);
  const current = TASKS.find((task) => task.label === label) ?? TASKS[0];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-pretty">Anyone can add to it. Paste this prompt into your coding agent:</p>
      <ToggleGroup.Root
        label="What your agent should do"
        variant="pill"
        value={label}
        onValueChange={setLabel}
      >
        {TASKS.map((task) => (
          <ToggleGroup.Item key={task.label} value={task.label}>
            {task.label}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
      <Prompt text={current.prompt} />
      <div className="grid">
        {TASKS.map((task) => (
          <ol
            key={task.label}
            className={cn(
              "col-start-1 row-start-1 flex list-decimal flex-col gap-1.5 pl-5 text-pretty marker:text-faint",
              task !== current && "invisible",
            )}
          >
            {task.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        ))}
      </div>
      <p className="text-pretty">
        You can also <Link href="/bugs.md">read the full instructions</Link>, or{" "}
        <Link href="https://github.com/aidenybai/tla-ts/issues/new?template=bug.yml">
          open an issue
        </Link>{" "}
        with a bug you found.
      </p>
    </div>
  );
};
