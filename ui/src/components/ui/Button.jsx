import { forwardRef } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cn } from "../../lib/cn";
import s from "./ui.module.scss";

// Global classes from App.scss: the same ones react-bootstrap and plain <button className="btn ..."> use.
const VARIANT = { primary: "btn-primary", secondary: "btn-secondary", outline: "btn-secondary", ghost: "btn-ghost", destructive: "btn-danger", link: "btn-link" };
const SIZE = { sm: "btn-sm", default: "", lg: "btn-lg", icon: "btn-icon", "icon-sm": "btn-icon btn-sm", "icon-lg": "btn-icon btn-lg" };

export const Spinner = ({ className }) => (
  <svg className={cn(s.spinner, className)} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".25" strokeWidth="3" />
    <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
  </svg>
);

/**
 * Pill button. variant: primary | secondary (outline = alias) | ghost | destructive | link.
 * size: sm 28 | default 32 | lg 40 | icon | icon-sm | icon-lg. `busy` shows a spinner and disables it.
 * Icon-only buttons need an aria-label.
 */
export const Button = forwardRef(function Button(
  { variant = "primary", size = "default", busy = false, asChild = false, className, children, disabled, type = "button", ...props },
  ref,
) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      ref={ref}
      type={asChild ? undefined : type}
      className={cn("btn", VARIANT[variant], SIZE[size], className)}
      disabled={asChild ? undefined : disabled || busy}
      aria-busy={busy || undefined}
      {...props}
    >
      {busy && !asChild ? <><Spinner />{size.startsWith("icon") ? null : children}</> : children}
    </Comp>
  );
});
