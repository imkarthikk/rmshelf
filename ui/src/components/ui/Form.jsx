import { forwardRef, useId, cloneElement, isValidElement } from "react";
import * as SelectP from "@radix-ui/react-select";
import * as SwitchP from "@radix-ui/react-switch";
import * as CheckboxP from "@radix-ui/react-checkbox";
import { Check, ChevronDown, Minus } from "lucide-react";
import { cn } from "../../lib/cn";
import s from "./ui.module.scss";

/** Pill text input (§3.2). Pass aria-invalid for the error look. */
export const Input = forwardRef(function Input({ className, ...props }, ref) {
  return <input ref={ref} className={cn(s.input, className)} {...props} />;
});

/** 8px-radius auto-growing textarea (§3.3). */
export const Textarea = forwardRef(function Textarea({ className, ...props }, ref) {
  return <textarea ref={ref} className={cn(s.textarea, className)} {...props} />;
});

/**
 * Label + one control + optional hint or error, stacked. Wires id, aria-describedby and aria-invalid
 * into the child control.
 */
export function Field({ label, hint, error, children, className }) {
  const id = useId();
  const msgId = `${id}-msg`;
  const control = isValidElement(children)
    ? cloneElement(children, {
        id: children.props.id || id,
        "aria-describedby": hint || error ? msgId : undefined,
        "aria-invalid": error ? true : children.props["aria-invalid"],
      })
    : children;
  return (
    <div className={cn(s.field, className)}>
      {label && <label className={s.label} htmlFor={children?.props?.id || id}>{label}</label>}
      {control}
      {error ? <p id={msgId} className={s.error}>{error}</p> : hint ? <p id={msgId} className={s.hint}>{hint}</p> : null}
    </div>
  );
}

/**
 * Pill select (§3.4). options: [{ value, label, disabled? }]. Controlled with value/onValueChange.
 */
export const Select = forwardRef(function Select(
  { options, value, defaultValue, onValueChange, placeholder = "Select…", size, disabled, name, className, id, ...aria },
  ref,
) {
  return (
    <SelectP.Root value={value} defaultValue={defaultValue} onValueChange={onValueChange} disabled={disabled} name={name}>
      <SelectP.Trigger ref={ref} id={id} className={cn(s.selectTrigger, size === "sm" && s.sm, className)} {...aria}>
        <SelectP.Value placeholder={placeholder} />
        <SelectP.Icon asChild><ChevronDown strokeWidth={1.5} /></SelectP.Icon>
      </SelectP.Trigger>
      <SelectP.Portal>
        <SelectP.Content className={s.selectContent} position="popper" sideOffset={4} collisionPadding={4}>
          <SelectP.Viewport>
            {options.map((o) => (
              <SelectP.Item key={o.value} value={o.value} disabled={o.disabled} className={s.selectItem}>
                <SelectP.ItemText>{o.label}</SelectP.ItemText>
                <SelectP.ItemIndicator className={s.itemIndicator}><Check strokeWidth={1.5} /></SelectP.ItemIndicator>
              </SelectP.Item>
            ))}
          </SelectP.Viewport>
        </SelectP.Content>
      </SelectP.Portal>
    </SelectP.Root>
  );
});

/** Switch (§3.5): checked/onCheckedChange. Give it an aria-label or wrap it in a <label>. */
export const Switch = forwardRef(function Switch({ className, ...props }, ref) {
  return (
    <SwitchP.Root ref={ref} className={cn(s.switch, className)} {...props}>
      <SwitchP.Thumb className={s.thumb} />
    </SwitchP.Root>
  );
});

/** Checkbox (§3.6): checked = true | false | "indeterminate". `label` renders a clickable label. */
export const Checkbox = forwardRef(function Checkbox({ className, label, ...props }, ref) {
  const box = (
    <CheckboxP.Root ref={ref} className={cn(s.checkbox, className)} {...props}>
      <CheckboxP.Indicator className={s.check}>
        {props.checked === "indeterminate" ? <Minus strokeWidth={2.5} /> : <Check strokeWidth={2.5} />}
      </CheckboxP.Indicator>
    </CheckboxP.Root>
  );
  return label ? <label className={s.choice}>{box}{label}</label> : box;
});
