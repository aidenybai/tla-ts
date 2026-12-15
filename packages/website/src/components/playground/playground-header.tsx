import { IconGear } from "@pierre/icons";
import type { ReactNode } from "react";
import { cn } from "cn";
import { APPLE_PLATFORM } from "@/lib/utils";
import { PLAYGROUND_EXAMPLES } from "@/lib/playground-examples";
import { usePlaygroundView } from "@/lib/playground-view";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { Logo } from "@/components/logo";
import { usePlayground } from "./playground-context";
import { RunIcon } from "@/components/run-icon";
import { useTheme } from "@/components/theme-switcher";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { buttonVariants } from "@/components/ui/button-variants";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { Select } from "@/components/ui/select";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { Tooltip } from "@/components/ui/tooltip";

const SHORTCUT_SCRIPT = `if (!${APPLE_PLATFORM}.test(navigator.platform)) { const button = document.currentScript.previousElementSibling; button.querySelector("kbd").textContent = "Ctrl ↵"; button.setAttribute("aria-keyshortcuts", "Control+Enter"); }`;

const PlaygroundMode = () => {
  const mode = usePlaygroundView((view) => view.mode);
  const setMode = usePlaygroundView((view) => view.setMode);
  return (
    <ToggleGroup.Root
      label="View"
      variant="pill"
      value={mode}
      onValueChange={(value) => setMode(value === "statechart" ? "statechart" : "code")}
    >
      <ToggleGroup.Item value="code">Code</ToggleGroup.Item>
      <ToggleGroup.Item value="statechart">Statechart</ToggleGroup.Item>
    </ToggleGroup.Root>
  );
};

interface HeaderProps {
  children: ReactNode;
}

export const PlaygroundHeader = (props: HeaderProps) => (
  <header className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2.5">
    <a
      href="/"
      className="group/logo relative -m-2 flex shrink-0 items-center gap-2 rounded-lg p-2 font-medium text-foreground outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-faint focus-visible:outline-solid pointer-coarse:min-h-11 pointer-coarse:min-w-11"
    >
      <Logo />
      <span className="inline-block w-[3.82em] font-pixel text-lg/8 font-normal whitespace-nowrap max-sm:sr-only">
        TLA-ts
      </span>
    </a>
    <h1 className="sr-only">Playground</h1>
    <PlaygroundMode />
    <div className="ml-auto flex min-w-0 items-center gap-2 max-sm:w-full">{props.children}</div>
  </header>
);

export const PlaygroundSettings = () => {
  const isArrowsShown = usePlaygroundView((view) => view.isArrowsShown);
  const setIsArrowsShown = usePlaygroundView((view) => view.setIsArrowsShown);
  const theme = useTheme();
  return (
    <DropdownMenu.Root>
      <Tooltip.Root>
        <Tooltip.Trigger
          render={
            <DropdownMenu.Trigger
              aria-label="Settings"
              className={cn(buttonVariants({ size: "icon" }))}
            />
          }
        >
          <IconGear />
        </Tooltip.Trigger>
        <Tooltip.Content>Settings</Tooltip.Content>
      </Tooltip.Root>
      <DropdownMenu.Content align="end">
        <DropdownMenu.Item onClick={() => setIsArrowsShown(!isArrowsShown)}>
          {isArrowsShown ? "Hide arrows" : "Show arrows"}
        </DropdownMenu.Item>
        <DropdownMenu.Separator />
        <DropdownMenu.Group>
          <DropdownMenu.Label>Theme</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={theme.theme} onValueChange={theme.setTheme}>
            <DropdownMenu.RadioItem value="system">System</DropdownMenu.RadioItem>
            <DropdownMenu.RadioItem value="light">Light</DropdownMenu.RadioItem>
            <DropdownMenu.RadioItem value="dark">Dark</DropdownMenu.RadioItem>
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Group>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  );
};

const SHARED_NAME_SCRIPT = `{const shared = new URLSearchParams(location.hash.slice(1)); const name = shared.get("file") ?? (shared.has("code") ? "example.ts" : null); if (name !== null && (shared.has("code") || ${JSON.stringify(PLAYGROUND_EXAMPLES.map((example) => example.fileName))}.includes(name))) document.currentScript.previousElementSibling.textContent = name;}`;

export const PlaygroundFiles = () => {
  const playground = usePlayground();
  const isHydrated = useIsHydrated();
  return (
    <Select.Root
      value={playground.fileName}
      onValueChange={(fileName) => fileName !== null && playground.selectExample(fileName)}
    >
      <Select.Trigger
        aria-label="Example"
        className="min-w-0 shrink max-sm:flex-1 pointer-coarse:min-w-9"
      >
        <span suppressHydrationWarning className="truncate">
          {playground.fileName}
        </span>
        {!isHydrated && <script dangerouslySetInnerHTML={{ __html: SHARED_NAME_SCRIPT }} />}
      </Select.Trigger>
      <Select.Content>
        {PLAYGROUND_EXAMPLES.map((example) => (
          <Select.Item key={example.fileName} value={example.fileName}>
            {example.fileName}
          </Select.Item>
        ))}
      </Select.Content>
    </Select.Root>
  );
};

export const PlaygroundRun = () => {
  const playground = usePlayground();
  const isHydrated = useIsHydrated();
  const isControl = isHydrated && !APPLE_PLATFORM.test(navigator.platform);
  return (
    <>
      <Button
        ref={playground.runButtonRef}
        aria-label={playground.isRunning ? "Stop" : "Run"}
        aria-keyshortcuts={isControl ? "Control+Enter" : "Meta+Enter"}
        suppressHydrationWarning
        disabled={!playground.canRun && !playground.isRunning}
        variant={playground.isRunning ? "outline" : "success"}
        onClick={(event) => {
          if (!playground.isRunning) playground.run();
          else if (event.detail < 2) playground.stop();
        }}
      >
        <RunIcon state={playground.isRunning ? "running" : "idle"} />
        <span className="grid">
          <span className={cn("[grid-area:1/1]", playground.isRunning && "invisible")}>Run</span>
          <span className={cn("[grid-area:1/1]", !playground.isRunning && "invisible")}>Stop</span>
        </span>
        <Kbd
          isInline
          suppressHydrationWarning
          className={cn("max-sm:hidden pointer-coarse:hidden", playground.isRunning && "invisible")}
        >
          {isControl ? "Ctrl ↵" : "⌘↵"}
        </Kbd>
      </Button>
      {!isHydrated && <script dangerouslySetInnerHTML={{ __html: SHORTCUT_SCRIPT }} />}
    </>
  );
};
