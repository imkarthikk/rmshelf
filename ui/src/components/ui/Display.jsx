import { forwardRef, useState } from "react";
import { Info, CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { cn } from "../../lib/cn";
import s from "./ui.module.scss";

const BADGE = { default: s.badgeDefault, secondary: s.badgeSecondary, outline: s.badgeOutline, destructive: s.badgeDestructive };

/** Badge (§3.9). variant: default | secondary | outline | destructive | info | success | warning | neutral. */
export const Badge = ({ variant = "outline", className, ...props }) => (
  <span className={cn(s.badge, BADGE[variant] || s[`badge-${variant}`], className)} {...props} />
);

/** Count pill (§2.3): blue tinted, tabular, capped at 99+. Renders nothing for 0. */
export const Count = ({ value, className }) =>
  value > 0 ? <span className={cn(s.count, className)}>{value > 99 ? "99+" : value}</span> : null;

/** Card (§3.10). Use with CardHeader / CardTitle / CardDescription / CardAction / CardContent / CardFooter. */
export const Card = ({ className, ...p }) => <div className={cn(s.card, className)} {...p} />;
export const CardHeader = ({ className, ...p }) => <div className={cn(s.cardHeader, className)} {...p} />;
export const CardTitle = ({ className, as: H = "h3", ...p }) => <H className={cn(s.cardTitle, className)} {...p} />;
export const CardDescription = ({ className, ...p }) => <p className={cn(s.cardDescription, className)} {...p} />;
export const CardAction = ({ className, ...p }) => <div className={cn(s.cardAction, className)} {...p} />;
export const CardContent = ({ className, ...p }) => <div className={cn(s.cardContent, className)} {...p} />;
export const CardFooter = ({ className, ...p }) => <div className={cn(s.cardFooter, className)} {...p} />;

/**
 * Table (§3.11): 32.5px header, 30.25px rows. Write plain <thead>/<tbody>/<tr>/<th>/<td> inside.
 * Mark a selected row with data-state="selected". Muted cells: className={tableMuted}.
 */
export const Table = forwardRef(function Table({ className, ...p }, ref) {
  return (
    <div className={s.tableWrap}>
      <table ref={ref} className={cn(s.table, className)} {...p} />
    </div>
  );
});
export const tableMuted = s.muted;

/** Skeleton (§3.16): size it with className or style. */
export const Skeleton = ({ className, ...p }) => <div aria-hidden="true" className={cn(s.skeleton, className)} {...p} />;

/**
 * Empty state (§3.18). ONE structure: icon, title, copy, optional action (usually one <Button>).
 * Copy rule (§8): state the fact, then the next step.
 */
export function EmptyState({ icon: Icon, title, children, action, className }) {
  return (
    <div className={cn(s.empty, className)}>
      <div className={s.emptyHeader}>
        {Icon && <div className={s.emptyMedia}><Icon strokeWidth={1.5} aria-hidden="true" /></div>}
        <h2 className={s.emptyTitle}>{title}</h2>
        {children && <p className={s.emptyCopy}>{children}</p>}
      </div>
      {action}
    </div>
  );
}

const initials = (name = "") =>
  name.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("") || "?";

/** Avatar (§3.19): round, image or initials. size in px (default 19.5, shell uses 16.25). */
export function Avatar({ src, name, size = 19.5, className }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={cn(s.avatar, className)} style={{ "--size": `${size}px` }} role="img" aria-label={name}>
      {src && !broken ? <img src={src} alt="" onError={() => setBroken(true)} /> : initials(name)}
    </span>
  );
}

export const Kbd = ({ className, ...p }) => <kbd className={cn(s.kbd, className)} {...p} />;

const BANNER_ICON = { info: Info, success: CircleCheck, error: CircleAlert, warning: TriangleAlert };

/** Inline alert. variant: info | success | warning | error. Optional icon, title, action (a small Button); other props go to the root. */
export function Banner({ variant = "info", icon, title, children, action, className, ...p }) {
  const Icon = icon || BANNER_ICON[variant];
  return (
    <div className={cn(s.banner, s[`banner-${variant}`], className)} role={variant === "error" ? "alert" : "status"} {...p}>
      <Icon strokeWidth={1.5} aria-hidden="true" />
      <div className={s.bannerBody}>
        {title && <span className={s.bannerTitle}>{title}</span>}
        {children && <span className={s.bannerText}>{children}</span>}
      </div>
      {action && <div className={s.bannerAction}>{action}</div>}
    </div>
  );
}
