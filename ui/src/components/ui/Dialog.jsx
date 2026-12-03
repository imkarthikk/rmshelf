import * as D from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "./Button";
import s from "./ui.module.scss";

/**
 * Dialog (§3.12). Controlled: open/onOpenChange. `trigger` is optional (an element).
 * Header = title + optional description. `footer` renders right-aligned (Cancel first, primary last).
 */
export function Dialog({ open, onOpenChange, trigger, title, description, children, footer, className, side }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <D.Trigger asChild>{trigger}</D.Trigger>}
      <D.Portal>
        <D.Overlay className={s.overlay} />
        <D.Content
          className={cn(side ? cn(s.sheet, s[side]) : s.dialog, className)}
          // No description: tell Radix so it does not warn.
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <div className={s.dialogHeader}>
            <D.Title className={s.dialogTitle}>{title}</D.Title>
            {description && <D.Description className={s.dialogDescription}>{description}</D.Description>}
          </div>
          {children}
          {footer && <div className={s.dialogFooter}>{footer}</div>}
          <D.Close className={s.close} aria-label="Close"><X strokeWidth={1.5} /></D.Close>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** Sheet (§3.12): a Dialog that slides in from `side` ("right" default, or "left"). */
export const Sheet = ({ side = "right", ...props }) => <Dialog side={side} {...props} />;

/**
 * The ONE form-dialog pattern: title, description, fields stacked (use <Field>), footer "Cancel" then the
 * primary action. Button-label rule: the primary label repeats the title's verb + object, sentence case,
 * 1-3 words ("New folder" → "Create folder", "Rename file" → "Rename"). Enter submits.
 * onSubmit(event) may return a promise: the dialog shows `busy` until you close it.
 */
export function FormDialog({ open, onOpenChange, title, description, submitLabel, onSubmit, busy, disabled, destructive, children, trigger }) {
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange?.(o)}
      trigger={trigger}
      title={title}
      description={description}
    >
      <form
        className={s.dialogBody}
        noValidate
        onSubmit={(e) => { e.preventDefault(); if (!busy && !disabled) onSubmit?.(e); }}
      >
        {children}
        <div className={s.dialogFooter}>
          <Button variant="outline" onClick={() => onOpenChange?.(false)} disabled={busy}>Cancel</Button>
          <Button type="submit" variant={destructive ? "destructive" : "primary"} busy={busy} disabled={disabled}>{submitLabel}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Confirm (delete, empty trash): short question title ("Delete 3 files?"), destructive action on the right. */
export const ConfirmDialog = ({ confirmLabel = "Delete", destructive = true, ...props }) => (
  <FormDialog submitLabel={confirmLabel} destructive={destructive} {...props} />
);
