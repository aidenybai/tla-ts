import { IconColorAuto, IconColorDark, IconColorLight } from "@pierre/icons";
import { ThemeSwitcher } from "./theme-switcher";

export const ThemeMenu = () => (
  <ThemeSwitcher.Root>
    <ThemeSwitcher.Option value="system" label="System theme">
      <IconColorAuto className="size-4" />
    </ThemeSwitcher.Option>
    <ThemeSwitcher.Option value="light" label="Light theme">
      <IconColorLight className="size-4" />
    </ThemeSwitcher.Option>
    <ThemeSwitcher.Option value="dark" label="Dark theme">
      <IconColorDark className="size-4" />
    </ThemeSwitcher.Option>
  </ThemeSwitcher.Root>
);
