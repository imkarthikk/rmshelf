import { forwardRef } from "react";
import * as M from "@radix-ui/react-dropdown-menu";
import * as P from "@radix-ui/react-popover";
import * as T from "@radix-ui/react-tooltip";
import { Check, ChevronRight } from "lucide-react";
import { cn } from "../../lib/cn";
import s from "./ui.module.scss";

/**
 * Dropdown menu (§3.13). `trigger` is one element (a Button). Children: MenuItem, MenuLabel,
 * MenuSeparator, MenuRadioGroup/MenuRadioItem, MenuSub.
 */
export function DropdownMenu({ trigger, children, align = "start", side = "bottom", className, ...rootProps }) {
  return (
    <M.Root {...rootProps}>
      <M.Trigger asChild>{trigger}</M.Trigger>
      <M.Portal>
        <M.Content className={cn(s.menu, className)} align={align} side={side} sideOffset={4} collisionPadding={6}>
          {children}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

/** Menu row: icon (lucide component), label, optional shortcut. `danger` for destructive. onSelect(e). */
export const MenuItem = forwardRef(function MenuItem({ icon: Icon, shortcut, danger, children, className, ...p }, ref) {
  return (
    <M.Item ref={ref} className={cn(s.menuItem, danger && s.danger, className)} {...p}>
      {Icon && <Icon strokeWidth={1.5} aria-hidden="true" />}
      {children}
      {shortcut && <span className={s.shortcut}>{shortcut}</span>}
    </M.Item>
  );
});
export const MenuLabel = (p) => <M.Label className={s.menuLabel} {...p} />;
export const MenuSeparator = () => <M.Separator className={s.menuSeparator} />;
export const MenuRadioGroup = M.RadioGroup;
export const MenuRadioItem = ({ icon: Icon, children, ...p }) => (
  <M.RadioItem className={cn(s.menuItem, s.checkable)} {...p}>
    {Icon && <Icon strokeWidth={1.5} aria-hidden="true" />}
    {children}
    <M.ItemIndicator className={s.itemIndicator}><Check strokeWidth={1.5} /></M.ItemIndicator>
  </M.RadioItem>
);
/** Submenu: `label` + `icon` on the row, children are the sub items. */
export const MenuSub = ({ label, icon: Icon, children }) => (
  <M.Sub>
    <M.SubTrigger className={s.menuItem}>
      {Icon && <Icon strokeWidth={1.5} aria-hidden="true" />}
      {label}
      <ChevronRight strokeWidth={1.5} style={{ marginInlineStart: "auto" }} aria-hidden="true" />
    </M.SubTrigger>
    <M.Portal>
      <M.SubContent className={s.menu} sideOffset={6} collisionPadding={6}>{children}</M.SubContent>
    </M.Portal>
  </M.Sub>
);

/** Popover: same surface as menus, 1rem padding, for small forms or details. */
export function Popover({ trigger, children, align = "center", side = "bottom", className, ...rootProps }) {
  return (
    <P.Root {...rootProps}>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal>
        <P.Content className={cn(s.popover, className)} align={align} side={side} sideOffset={4} collisionPadding={6}>
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

/** Tooltip (§3.14): label plus optional shortcut, no sentence ("Search", "⌘K"). Opens with no delay. */
export function Tooltip({ label, shortcut, side = "bottom", children }) {
  if (!label) return children;
  return (
    <T.Provider delayDuration={0} skipDelayDuration={0}>
      <T.Root>
        <T.Trigger asChild>{children}</T.Trigger>
        <T.Portal>
          <T.Content className={s.tooltip} side={side} sideOffset={6} collisionPadding={6}>
            {label}
            {shortcut && <kbd>{shortcut}</kbd>}
          </T.Content>
        </T.Portal>
      </T.Root>
    </T.Provider>
  );
}
