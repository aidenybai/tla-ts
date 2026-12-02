import { Check } from "@phosphor-icons/react";
import { Menu } from "@base-ui/react/menu";
import { cn } from "cn";

const ITEM_CLASS_NAME =
  "relative flex cursor-default items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-foreground/6 pointer-coarse:py-2";

const DropdownMenuRoot = (props: Menu.Root.Props) => (
  <Menu.Root data-slot="dropdown-menu" {...props} />
);

interface TriggerProps extends Omit<Menu.Trigger.Props, "className"> {
  className?: string;
}

const DropdownMenuTrigger = (props: TriggerProps) => (
  <Menu.Trigger data-slot="dropdown-menu-trigger" {...props} />
);

interface ContentProps extends Omit<Menu.Popup.Props, "className"> {
  align?: Menu.Positioner.Props["align"];
}

const DropdownMenuContent = (props: ContentProps) => {
  const { align, ...popupProps } = props;
  return (
    <Menu.Portal>
      <Menu.Positioner
        align={align ?? "start"}
        sideOffset={6}
        className="isolate z-50 outline-none"
      >
        <Menu.Popup
          data-slot="dropdown-menu-content"
          {...popupProps}
          className="max-h-[min(var(--available-height),20rem)] min-w-[max(var(--anchor-width),12rem)] origin-(--transform-origin) overflow-y-auto rounded-xl bg-popover p-1.5 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none transition-[opacity,scale] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] data-ending-style:scale-95 data-ending-style:opacity-0 data-ending-style:ease-(--ease-exit) data-instant:transition-none data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none"
        />
      </Menu.Positioner>
    </Menu.Portal>
  );
};

const DropdownMenuRadioGroup = (props: Menu.RadioGroup.Props) => (
  <Menu.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />
);

const DropdownMenuRadioItem = (props: Omit<Menu.RadioItem.Props, "className">) => (
  <Menu.RadioItem
    data-slot="dropdown-menu-radio-item"
    closeOnClick
    {...props}
    className={cn(ITEM_CLASS_NAME, "group/radio-item")}
  >
    <span
      aria-hidden
      className="grid size-5 shrink-0 place-items-center rounded-full border border-input text-primary-foreground transition-colors duration-150 ease-out group-data-checked/radio-item:border-transparent group-data-checked/radio-item:bg-primary motion-reduce:transition-none"
    >
      <Menu.RadioItemIndicator className="grid">
        <Check weight="bold" className="size-3" />
      </Menu.RadioItemIndicator>
    </span>
    {props.children}
  </Menu.RadioItem>
);

const DropdownMenuItem = (props: Omit<Menu.Item.Props, "className">) => (
  <Menu.Item data-slot="dropdown-menu-item" {...props} className={ITEM_CLASS_NAME} />
);

const DropdownMenuGroup = (props: Menu.Group.Props) => (
  <Menu.Group data-slot="dropdown-menu-group" {...props} />
);

const DropdownMenuLabel = (props: Menu.GroupLabel.Props) => (
  <Menu.GroupLabel
    data-slot="dropdown-menu-label"
    {...props}
    className="px-2.5 py-1.5 text-xs text-muted-foreground"
  />
);

const DropdownMenuSeparator = () => (
  <Menu.Separator data-slot="dropdown-menu-separator" className="-mx-1.5 my-1.5 h-px bg-border" />
);

export const DropdownMenu = {
  Root: DropdownMenuRoot,
  Trigger: DropdownMenuTrigger,
  Content: DropdownMenuContent,
  RadioGroup: DropdownMenuRadioGroup,
  RadioItem: DropdownMenuRadioItem,
  Item: DropdownMenuItem,
  Group: DropdownMenuGroup,
  Label: DropdownMenuLabel,
  Separator: DropdownMenuSeparator,
};
