import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { useIsHydrated } from "@/hooks/use-is-hydrated";

const STORAGE_KEY = "tla-ts-theme";
const THEME_EVENT = "tla-ts-theme-change";
const PRESS_STORED_THEME = `{const theme=localStorage.getItem("${STORAGE_KEY}")??"system";for(const option of document.currentScript.previousElementSibling.children)option.setAttribute("aria-pressed",option.dataset.value===theme)}`;

const DARK_QUERY = "(prefers-color-scheme: dark)";
const getTheme = () => localStorage.getItem(STORAGE_KEY) ?? "system";

const applyTheme = () => {
  const theme = getTheme();
  document.documentElement.classList.toggle(
    "dark",
    theme === "dark" || (theme === "system" && matchMedia(DARK_QUERY).matches),
  );
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute(
      "content",
      getComputedStyle(document.documentElement).getPropertyValue("--background"),
    );
  dispatchEvent(new Event(THEME_EVENT));
};

export const useSystemTheme = () => {
  useEffect(() => {
    const media = matchMedia(DARK_QUERY);
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) applyTheme();
    };
    media.addEventListener("change", applyTheme);
    addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", applyTheme);
      removeEventListener("storage", onStorage);
    };
  }, []);
};

const subscribeToTheme = (onChange: () => void) => {
  addEventListener(THEME_EVENT, onChange);
  return () => removeEventListener(THEME_EVENT, onChange);
};

interface RootProps {
  children: ReactNode;
}

export const useTheme = () => ({
  theme: useSyncExternalStore(subscribeToTheme, getTheme, () => "system"),
  setTheme: (nextTheme: string) => {
    if (nextTheme === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, nextTheme);
    applyTheme();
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
