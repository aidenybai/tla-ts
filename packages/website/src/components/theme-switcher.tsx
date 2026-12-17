import { useSyncExternalStore, type ReactNode } from "react";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { useIsHydrated } from "@/hooks/use-is-hydrated";

const STORAGE_KEY = "tla-ts-theme";
const THEME_EVENT = "tla-ts-theme-change";
const PRESS_STORED_THEME = `{const theme=localStorage.getItem("${STORAGE_KEY}")??"system";for(const option of document.currentScript.previousElementSibling.children)option.setAttribute("aria-pressed",option.dataset.value===theme)}`;

const subscribeToTheme = (onChange: () => void) => {
  addEventListener(THEME_EVENT, onChange);
  return () => removeEventListener(THEME_EVENT, onChange);
};

interface RootProps {
  children: ReactNode;
}

export const useTheme = () => ({
  theme: useSyncExternalStore(
    subscribeToTheme,
    () => localStorage.getItem(STORAGE_KEY) ?? "system",
    () => "system",
  ),
  setTheme: (nextTheme: string) => {
    if (nextTheme === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, nextTheme);
    document.documentElement.classList.toggle(
      "dark",
      nextTheme === "dark" ||
        (nextTheme === "system" && matchMedia("(prefers-color-scheme: dark)").matches),
    );
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute(
        "content",
        getComputedStyle(document.documentElement).getPropertyValue("--background"),
      );
    dispatchEvent(new Event(THEME_EVENT));
  },
});

const ThemeSwitcherRoot = (props: RootProps) => {
  const theme = useTheme();
  const isHydrated = useIsHydrated();
  return (
    <>
      <ToggleGroup.Root
        label="Theme"
        variant="outline"
        value={theme.theme}
        onValueChange={theme.setTheme}
      >
        {props.children}
      </ToggleGroup.Root>
      {!isHydrated && <script dangerouslySetInnerHTML={{ __html: PRESS_STORED_THEME }} />}
    </>
  );
};

interface OptionProps {
  value: "system" | "light" | "dark";
  label: string;
  children: ReactNode;
}

const ThemeSwitcherOption = (props: OptionProps) => (
  <ToggleGroup.Item value={props.value} label={props.label}>
    {props.children}
  </ToggleGroup.Item>
);

export const ThemeSwitcher = {
  Root: ThemeSwitcherRoot,
  Option: ThemeSwitcherOption,
};
