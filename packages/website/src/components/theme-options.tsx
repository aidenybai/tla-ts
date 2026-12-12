import { useTheme } from "./theme-switcher";
import { DropdownMenu } from "./ui/dropdown-menu";

export const ThemeOptions = () => {
  const theme = useTheme();
  return (
    <DropdownMenu.Group>
      <DropdownMenu.Label>Theme</DropdownMenu.Label>
      <DropdownMenu.RadioGroup value={theme.theme} onValueChange={theme.setTheme}>
        <DropdownMenu.RadioItem value="system">System</DropdownMenu.RadioItem>
        <DropdownMenu.RadioItem value="light">Light</DropdownMenu.RadioItem>
        <DropdownMenu.RadioItem value="dark">Dark</DropdownMenu.RadioItem>
      </DropdownMenu.RadioGroup>
    </DropdownMenu.Group>
  );
};
