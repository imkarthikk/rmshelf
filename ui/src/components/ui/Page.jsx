import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import s from "./ui.module.scss";

/**
 * Page header (§2.6): the ONE title pattern for every page. Sticky; turns glass with a hairline once
 * content scrolls under it. Inner width and left edge match PageContainer exactly.
 * title (h1, 16.25px/600), lede (13px muted), actions (right, gap 6.5px), tabs (row under the title),
 * leading (optional slot before the title, e.g. the mobile sidebar button).
 */
export function PageHeader({ title, lede, actions, tabs, leading, className }) {
  const sentinel = useRef(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !window.IntersectionObserver) return;
    const io = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <>
      <div ref={sentinel} className={s.sentinel} aria-hidden="true" />
      <header className={cn(s.pageHeader, className)} data-stuck={stuck || undefined}>
        <div className={s.pageHeaderInner}>
          <div className={s.pageHeaderText}>
            {leading}
            <div style={{ minWidth: 0 }}>
              <h1 className={s.pageTitle}>{title}</h1>
              {lede && <p className={s.pageLede}>{lede}</p>}
            </div>
          </div>
          {actions && <div className={s.pageActions}>{actions}</div>}
        </div>
        {tabs && <div className={s.pageTabs}>{tabs}</div>}
      </header>
    </>
  );
}

/** Page content (§2.6): max-width 936px, centered, padding 26/19.5/91px. `full` = full-bleed (preview, screen share). */
export const PageContainer = ({ full, className, ...p }) => <div className={cn(s.page, full && s.full, className)} {...p} />;
