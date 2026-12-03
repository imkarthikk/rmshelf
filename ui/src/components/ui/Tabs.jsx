import * as TabsP from "@radix-ui/react-tabs";
import * as ToggleGroup from "@radix-ui/react-toggle-group";
import { cn } from "../../lib/cn";
import s from "./ui.module.scss";

/**
 * Pill tabs (§3.7). tabs: [{ value, label, icon? }]. Children: <TabsContent value="…">.
 * Controlled (value/onValueChange) or uncontrolled (defaultValue).
 */
export function Tabs({ tabs, children, className, listClassName, "aria-label": label, ...props }) {
  return (
    <TabsP.Root className={className} {...props}>
      <TabsP.List className={cn(s.tabsList, listClassName)} aria-label={label}>
        {tabs.map(({ value, label: l, icon: Icon, disabled }) => (
          <TabsP.Trigger key={value} value={value} disabled={disabled} className={s.tab}>
            {Icon && <Icon strokeWidth={1.5} aria-hidden="true" />}
            {l}
          </TabsP.Trigger>
        ))}
      </TabsP.List>
      {children}
    </TabsP.Root>
  );
}

export const TabsContent = ({ className, ...props }) => <TabsP.Content className={cn(s.tabsContent, className)} {...props} />;

/**
 * Segmented control: the pill tabs look for a value pick that is not a tab panel
 * (theme, list/grid). options: [{ value, label, icon? }]. Icon-only: set `iconOnly`, labels become aria-labels.
 */
export function SegmentedControl({ options, value, onValueChange, iconOnly, className, "aria-label": label }) {
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      // A pill toggle never clears: ignore the empty value Radix sends on re-click.
      onValueChange={(v) => v && onValueChange?.(v)}
      className={cn(s.tabsList, iconOnly && s.iconOnly, className)}
      aria-label={label}
    >
      {options.map(({ value: v, label: l, icon: Icon }) => (
        <ToggleGroup.Item key={v} value={v} className={s.tab} aria-label={iconOnly ? l : undefined} title={iconOnly ? l : undefined}>
          {Icon && <Icon strokeWidth={1.5} aria-hidden="true" />}
          {!iconOnly && l}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
