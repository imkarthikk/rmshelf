# rmshelf shell spec: port of the SupportWire webapp shell

Status: spec only, no code yet. Source of truth: `SupportWire/monorepo/apps/webapp` (read 2026-12-03).
Every number below comes from the source CSS/classes. Values marked **(m)** were also measured
with `getComputedStyle` in Chrome on a reconstruction built from the real compiled Tailwind CSS.

## The new look in 15 lines

1. A warm grey canvas (`--shell`) fills the window. Content floats on it.
2. Left: a 240px sidebar that sits directly on the canvas. It has no panel, no border, no shadow.
3. Right: one white "floating panel" with a 1px hairline border and 13px corners, 6.5px from every edge.
4. Sidebar top: brand/server switcher plus two small squircle icon buttons (search, upload).
5. Sidebar rows are quiet: 28px tall, 13px medium text at 80% ink, 14px stroke icons, 8px corners.
6. Hover tints a row with 5% ink. Active tints it with 8% ink. There is no colored active pill.
7. Blue appears only for primary actions, counts, focus rings and switches. Greys are pure neutral.
8. Sidebar bottom: the signed-in user. Its menu holds Account, Settings, Theme, Help and Log out.
9. There is no global top bar. Each page has its own header inside the panel: 16px semibold title,
   13px grey description, actions on the right.
10. Buttons, inputs, selects, tabs and toasts are pills. Cards are 10-14px rounded and flat.
11. The base type size is 13px. UI text is mostly 11-13px. The density is Linear-like.
12. Settings use a second floating panel (182px) as a sub-nav, with grouped, pill-shaped links.
13. Settings content is a stack of bordered cards: label column (260px) left, controls right.
14. Motion is short: 100ms for hover/press, 180ms for folds, 280ms for dialogs. Press scales to 0.97.
15. Dark mode is first class: near-black panel, darker warm canvas, 8% white hairlines, brighter blue.

Reference renders (reconstruction from source classes and compiled CSS, not the live app):
`docs/img/shell-ref-light.png`, `docs/img/shell-ref-dark.png`.

## 0. Ground rules for the port

| Rule | Detail |
|---|---|
| Root size | SupportWire sets `html { font-size: 13px }`. All Tailwind sizes are rem-based, so 1 Tailwind unit = `0.25rem` = **3.25px** (m). Port by setting `html{font-size:13px}` and writing sizes in rem, or use the px values in this doc. Both give identical pixels. |
| Breakpoints | Media queries ignore the html font size: `sm` 640px, `md` 768px, `lg` 1024px. |
| Stack | Keep React + SCSS. Port tokens as CSS custom properties. Do not add Tailwind. Replace react-bootstrap visuals component by component (or restyle them to these specs). |
| Direction | Use logical properties (`margin-inline-start`, `inset-inline-end`). SupportWire is RTL-ready. |
| Icons | lucide (rmshelf already uses `react-icons/lu`). Stroke width **1.5**. See §5. |
| Source of truth | The webapp code beats `SupportWire/design-system/sw-design-system.md` (that file still lists a black primary and 36px buttons, which the webapp no longer uses). |

## 1. Design tokens

### 1.1 Colors (paste as-is; OKLCH exactly as in `src/routes/layout.css`)

```css
:root {
  --gray-50: oklch(0.985 0 0);  --gray-100: oklch(0.965 0 0); --gray-200: oklch(0.925 0 0);
  --gray-300: oklch(0.87 0 0);  --gray-400: oklch(0.708 0 0); --gray-500: oklch(0.556 0 0);
  --gray-600: oklch(0.445 0 0); --gray-700: oklch(0.372 0 0); --gray-800: oklch(0.275 0 0);
  --gray-900: oklch(0.208 0 0); --gray-950: oklch(0.145 0 0);

  --background: oklch(1 0 0);            --foreground: var(--gray-950);
  --card: oklch(1 0 0);                  --card-foreground: var(--gray-950);
  --popover: oklch(1 0 0);               --popover-foreground: var(--gray-950);
  --primary: oklch(0.6073 0.1924 253.86); --primary-foreground: oklch(0.99 0 0);
  --secondary: var(--gray-100);          --secondary-foreground: var(--gray-900);
  --muted: var(--secondary);             --muted-foreground: var(--gray-500);
  --accent: var(--gray-100);             --accent-foreground: var(--gray-900);
  --destructive: oklch(0.55 0.2 25);     --destructive-foreground: oklch(1 0 0);

  --status-info: oklch(0.55 0.15 250);    --status-info-bg: oklch(0.95 0.02 250);
  --status-success: oklch(0.55 0.15 145); --status-success-bg: oklch(0.95 0.02 145);
  --status-warning: oklch(0.65 0.15 50);  --status-warning-bg: oklch(0.95 0.03 50);
  --status-neutral: var(--gray-500);      --status-neutral-bg: var(--gray-100);
  --presence-online: oklch(0.65 0.2 145); --presence-away: oklch(0.75 0.15 85);
  --presence-offline: var(--gray-400);

  --border: var(--gray-200);
  --input: var(--gray-200);
  --ring: oklch(60.73% 0.1924 253.86 / 50%);

  --shell: oklch(0.9589 0.002 63.23);      /* warm canvas behind the panels */
  --sidebar: oklch(0.9849 0.0014 106.42);  /* only used by .sw-glass-sidebar */
  --sidebar-foreground: var(--gray-950);
  --sidebar-primary: oklch(60.73% 0.1924 253.86); --sidebar-primary-foreground: oklch(0.99 0 0);
  --sidebar-accent: var(--gray-100);       --sidebar-accent-foreground: var(--gray-900);
  --sidebar-border: var(--gray-200);       --sidebar-ring: oklch(60.73% 0.1924 253.86 / 50%);
}

.dark {
  --background: oklch(0.1591 0 0);       --foreground: var(--gray-50);
  --card: oklch(0.16 0 0);               --card-foreground: var(--gray-50);
  --popover: oklch(0.16 0 0);            --popover-foreground: var(--gray-50);
  --primary: oklch(0.6773 0.1924 253.86); --primary-foreground: var(--foreground);
  --secondary: var(--gray-800);          --secondary-foreground: var(--gray-100);
  --muted: var(--secondary);             --muted-foreground: var(--gray-400);
  --accent: var(--gray-800);             --accent-foreground: var(--gray-100);
  --destructive: oklch(0.65 0.2 25);     --destructive-foreground: oklch(1 0 0);

  --status-info: oklch(0.7 0.12 250);    --status-info-bg: oklch(0.25 0.04 250);
  --status-success: oklch(0.7 0.12 145); --status-success-bg: oklch(0.25 0.04 145);
  --status-warning: oklch(0.75 0.12 50); --status-warning-bg: oklch(0.25 0.04 50);
  --status-neutral: var(--gray-400);     --status-neutral-bg: var(--gray-800);
  --presence-online: oklch(0.7 0.18 145); --presence-away: oklch(0.8 0.12 85);
  --presence-offline: var(--gray-500);

  --border: oklch(1 0 0 / 8%);
  --input: oklch(1 0 0 / 12%);
  --ring: oklch(67.73% 0.1924 253.86 / 50%);

  --shell: oklch(0.12 0.002 63.23);
  --sidebar: oklch(0.145 0.002 63.23);
  --sidebar-foreground: var(--gray-50);
  --sidebar-primary: oklch(67.73% 0.1924 253.86); --sidebar-primary-foreground: oklch(0.13 0 0);
  --sidebar-accent: var(--gray-800);     --sidebar-accent-foreground: var(--gray-100);
  --sidebar-border: oklch(1 0 0 / 8%);   --sidebar-ring: oklch(67.73% 0.1924 253.86 / 50%);
}

@media (prefers-contrast: more) {
  :root { --border: var(--gray-300); --input: var(--gray-300); --ring: oklch(60.73% 0.1924 253.86 / 70%); }
  .dark { --border: oklch(1 0 0 / 18%); --input: oklch(1 0 0 / 18%); }
}
```

Hex fallbacks (approximate, for `meta theme-color` and email only; do not use in CSS):

| Token | Light | Dark |
|---|---|---|
| background | `#ffffff` | `#0f0f0f` |
| foreground | `#0a0a0a` | `#fafafa` |
| shell | `#f1f0ef` | `#080807` |
| primary | `#1d8af5` (approx.) | `#40a3ff` (approx.) |
| border | `#e5e5e5` | `rgba(255,255,255,.08)` |
| muted-foreground | `#737373` | `#a1a1a1` |

Tinted colors used by the shell, written with `color-mix` in plain CSS:

| Name | Tailwind | Plain CSS |
|---|---|---|
| row hover | `bg-foreground/[0.05]` | `color-mix(in oklab, var(--foreground) 5%, transparent)` |
| row active | `bg-foreground/[0.08]` | `color-mix(in oklab, var(--foreground) 8%, transparent)` |
| row text | `text-foreground/80` | `color-mix(in oklab, var(--foreground) 80%, transparent)` |
| count pill bg | `bg-primary/10` | `color-mix(in oklab, var(--primary) 10%, transparent)` |
| header hairline | `border-border/40` | `color-mix(in oklab, var(--border) 40%, transparent)` |
| footer hairline / icon-btn border | `border-border/60` | `color-mix(in oklab, var(--border) 60%, transparent)` |
| focus ring | `ring-ring/50` 3px | `box-shadow: 0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent)` |
| dark input fill | `dark:bg-input/30` | `color-mix(in oklab, var(--input) 30%, transparent)` |

### 1.2 Typography

| Item | Value |
|---|---|
| Family (brand rule) | `--font-sans: "Inter Variable", Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif` via `@fontsource-variable/inter`. |
| Family (what the webapp ships today) | Tailwind default stack, no Inter loaded: `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif` **(m)**. On a Mac that renders SF Pro. See open question Q1. |
| Mono | `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace` |
| Root | `html { font-size: 13px }`, body line-height 1.5 (19.5px), `-webkit-font-smoothing: antialiased` on `<body>` |
| Weights | 400 normal, 500 medium (all nav rows, buttons, labels), 600 semibold (page titles, dialog titles, settings sub-nav header) |
| Font features | none set (`font-feature-settings: normal`). Counts use `font-variant-numeric: tabular-nums`. |
| Headings | `h1,h2,h3 { text-wrap: balance; letter-spacing: -0.02em }`, `h1 { letter-spacing: -0.025em }`. `p { text-wrap: pretty }` |
| Small text tracking | 9.75-11px text gets `+0.01em`. 9px text gets `+0.02em`. |

Type scale in use (px = computed at 13px root):

| Role | Tailwind | Size / line-height | Weight | Tracking |
|---|---|---|---|---|
| Page title (h1) | `text-xl tracking-tight` | 16.25 / 22.75 **(m)** | 600 | -0.025em |
| Auth / error title | `text-xl tracking-tight` | 16.25 / 22.75 | 600 | -0.025em |
| Dialog title | `text-lg leading-none` | 14.625 / 1 | 600 | -0.02em |
| Empty-state title | `text-lg tracking-tight` | 14.625 / 20.8 | 500 | -0.025em |
| Nav row, menus, descriptions | `text-[13px]` | 13 / 19.5 **(m)** | 500 rows, 400 text | 0 |
| Section label, settings links, helper | `text-[12px]` | 12 / 18 | 500 / 400 | 0 |
| Settings sub-label | `text-[11px]` | 11 / tight | 400 | +0.01em |
| Buttons, inputs, tabs, table, dialog desc | `text-sm` | 11.375 / 16.25 **(m)** | 500 (controls), 400 (table) | 0 |
| Badge, tooltip, kbd, chip | `text-xs` | 9.75 / 13 **(m)** | 500 | +0.01em |
| Count pill | `text-[10px]` | 10 / 15 **(m)** | 500 | +0.01em |

### 1.3 Radius

| Token | Value | Use |
|---|---|---|
| `--radius` | 10px | base (`rounded-lg`): cards, dialogs, popovers, menus, empty state |
| `--radius-sm` | 6px | badges, kbd, select items, command items |
| `--radius-md` | 8px | nav rows, icon buttons, menu items, tooltip, skeleton, textarea |
| `--radius-xl` | 14px | settings section cards **(m)** |
| `--radius-2xl` | 13px (1rem) | floating panels, command palette **(m)** |
| pill | 9999px | buttons, inputs, selects, tabs, chips, switch, toasts, count pills |
| checkbox | 4px | |

### 1.4 Shadows, borders

```css
--shadow-elevated: 0 1px 2px rgba(0,0,0,.04), 0 2px 4px rgba(0,0,0,.03), 0 8px 16px rgba(0,0,0,.05);
--shadow-sm: 0 1px 3px 0 rgb(0 0 0 / .1), 0 1px 2px -1px rgb(0 0 0 / .1);   /* segmented tab thumb */
--shadow-toast: 0 1px 2px rgb(0 0 0 / 18%), 0 8px 24px rgb(0 0 0 / 20%), 0 0 0 1px var(--border);
--shadow-palette: 0 25px 60px -12px rgba(0,0,0,.35), 0 0 0 1px rgba(0,0,0,.06);
```

- Cards, panels, dialogs, menus: **no shadow**, 1px `var(--border)` only. Floating bars (unsaved-changes bar) use `--shadow-elevated`.
- Every element defaults to `border-color: var(--border)`.
- Dark toast ring: `0 0 0 1px rgb(255 255 255 / 10%)`.

### 1.5 Spacing

1 unit = 3.25px. Used steps:

| Unit | px | Typical use |
|---|---|---|
| 0.5 | 1.625 | title→description gap, segmented padding |
| 1 | 3.25 | header gap between switcher and icon buttons |
| 1.5 | 4.875 | row icon→label gap, menu padding, footer padding |
| 2 | 6.5 | shell padding and gap, row padding-inline, cell padding |
| 3 | 9.75 | input padding-inline, dialog footer gap |
| 4 | 13 | page header padding-block, section gaps, dialog gap |
| 6 | 19.5 | page padding-inline (<640px), card padding, dialog padding |
| 8 | 26 | page padding-inline (>=640px), content padding-top, settings column gap |
| 28 | 91 | content padding-bottom (room for the sticky save bar) |

### 1.6 Motion

```css
--duration-fast: 100ms;   /* hover, press, color changes */
--duration-normal: 180ms; /* folds, chevrons, icon cross-fades, switch thumb */
--duration-slow: 280ms;   /* dialogs, sheets, theme reveal, collapsible panel width */
--ease-out-snappy: cubic-bezier(0.16, 1, 0.3, 1);  /* entrances, theme reveal */
--ease-spring: cubic-bezier(0.35, 1.55, 0.65, 1);  /* switch thumb, success pops */
```

- Never use the browser default `ease`. Hover/press use `ease-out`. Closing overlays use `ease-in`.
- Press feedback: `transform: scale(.97)` on `:active` for buttons, icon buttons, tabs, switches.
- Section fold: height slide 180ms (`cubicOut` in, `cubicIn` out). Chevron rotates -90deg when closed.
- Global nav progress bar: 2px top bar in `--primary`, appears only if navigation takes >150ms, 40% width bar sliding `1.2s linear infinite`.
- `prefers-reduced-motion: reduce`: all durations 0.01ms, no scale/blur in icon swaps, no theme reveal.
- `prefers-reduced-transparency: reduce`: remove backdrop blur, glass becomes opaque.

### 1.7 Z-index, focus

| Layer | z |
|---|---|
| sidebar | 1 |
| sticky page header, save bar | 20 |
| overlays: dialog, sheet, menu, select, tooltip, palette | 50 |
| nav progress, skip link | 9999 |

Focus: `outline: none; box-shadow: 0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent)`, on `:focus-visible` only. Inputs and buttons also switch `border-color` to `var(--ring)`. Default outline color for everything else: `ring/50`. A "Skip to main content" link (`href="#main-content"`) is the first focusable element.

### 1.8 Glass (sticky headers, palette)

```css
.sw-glass        { background: color-mix(in oklab, var(--background) 60%, transparent); }
.sw-glass-strong { background: color-mix(in oklab, var(--background) 95%, transparent); }
/* pair with backdrop-filter: blur(4px) (header) or blur(40px) (palette) */
```

## 2. Shell anatomy

### 2.1 Frame

```
┌ body: --shell, padding 6.5px, gap 6.5px, height 100vh ─────────────────────────┐
│ ┌ aside 240px ┐ ┌ main#main-content (flex 1, overflow hidden) ──────────────────┐│
│ │ header 40px │ │ ┌ floating panel: bg --background, 1px --border, radius 13px ┐││
│ │ nav (scroll)│ │ │  page header (sticky) / content (max-width 936px, centered)│││
│ │ footer 43px │ │ └────────────────────────────────────────────────────────────┘││
│ └─────────────┘ └───────────────────────────────────────────────────────────────┘│
└──────────────────────────────────────────────────────────────────────────────────┘
```

Source: `<div data-app-shell class="flex h-screen gap-2 bg-shell p-2">` + `<aside class="relative z-[1] flex h-full w-[240px] shrink-0 flex-col">` + `<main id="main-content" class="min-h-0 flex-1 overflow-hidden">`.

| Part | Value |
|---|---|
| Canvas | `background: var(--shell)`, `padding: 6.5px`, `gap: 6.5px` **(m)** |
| Sidebar | width 240px fixed, transparent (sits on canvas), inner `padding-inline: 6.5px`, `font-size: 13px` |
| Floating panel | `border-radius: 13px; border: 1px solid var(--border); background: var(--background); overflow: hidden` (inner scroll: `overflow: auto`) **(m)** |
| Two-column pages | two floating panels side by side, gap 6.5px. Sub-nav panel: 182px (`w-56`) for settings, 234px (`w-72`) default |
| Collapsible inner panel | `CollapsibleSidebar`: width animates `0 ↔ Npx`, 280ms ease-in-out. Collapsed state = 32.5px strip with an expand icon button and a vertical title. State in `localStorage` (`'1'`/`'0'`) |

### 2.2 Sidebar header (switcher slot + quick actions)

`<div class="mx-1 flex shrink-0 items-center gap-1 border-b border-border/40 py-2">`

| Part | Value |
|---|---|
| Container | margin-inline 3.25px, padding-block 6.5px, gap 3.25px, bottom hairline `border/40`, height 40px **(m)** |
| Switcher trigger | height 26px, padding-inline 4.875px, gap 6.5px, radius 8px, 13px/500, flex 1, hover `--sidebar-accent`, 100ms **(m)** |
| Switcher mark | 16.25px square (`size-5`), then name (truncate), then chevron-down 14px `--muted-foreground` |
| Switcher menu | dropdown below, align start, width 182px (`w-56`), items 13px |
| Icon buttons | 22.75px square, radius 8px, 1px `border/60`, transparent bg, icon 16px `--muted-foreground`; hover bg `foreground 5%` + text `--foreground`; active scale .97 **(m)** |
| Tooltips on icon buttons | side bottom, label plus shortcut, e.g. `Search ⌘K` |

**rmshelf use of the slot:** rmshelf logo (the existing tablet glyph, 16.25px, radius 4px) + server name (`rmshelf` or the configured host name). Menu items: Settings, Help (GitHub), Switch theme is not here (it is in the user menu). Quick actions: Search (opens command palette, `⌘K`), Upload (lucide `upload`, opens upload).

### 2.3 Nav rows

```css
.row { display:flex; align-items:center; gap:4.875px; height:28px; padding-inline:6.5px;
  border-radius:8px; font-size:13px; font-weight:500; color:color-mix(in oklab,var(--foreground) 80%,transparent);
  transition: background-color 100ms ease-out, color 100ms ease-out; user-select:none; cursor:pointer; }
.row:hover { background: color-mix(in oklab,var(--foreground) 5%,transparent); color: var(--foreground); }
.row[aria-current="page"] { background: color-mix(in oklab,var(--foreground) 8%,transparent); color: var(--foreground); }
.row svg { width:14px; height:14px; flex-shrink:0; }
```

| Part | Value |
|---|---|
| Row | 28px tall, full width (227px) **(m)**, 1px gap between rows (`space-y-px`) |
| Nav padding | 6.5px top and bottom, scrolls with hidden scrollbar, edge fade masks (24px gradient) only where content continues |
| Count pill | margin-inline-start auto, 10px/500 tabular, padding-inline 4.875px, height 15px, pill, bg `primary 10%`, text `--primary`; `99+` cap **(m)** |
| Active match | only the longest matching path is active (child route does not also light its parent) |
| Section header | 28px button, 12px/500 `--muted-foreground`, hover `--foreground`, no hover bg; label then chevron-down 12px; margin-top 13px from the previous group; chevron rotates -90deg when folded, 180ms |
| Fold persistence | `localStorage['sw:rail-collapsed:<scope>']` = JSON array of folded section ids. rmshelf key: `rmshelf:rail-collapsed` |

### 2.4 Sidebar footer (user menu)

`<div class="shrink-0 border-t border-border/60 py-1.5">`

| Part | Value |
|---|---|
| Container | top hairline `border/60`, padding-block 4.875px, height 43.3px **(m)** |
| Trigger | height 32.5px, padding-inline 6.5px, gap 6.5px, radius 8px, 13px/500, hover `--sidebar-accent` **(m)** |
| Content | avatar 16.25px round (initials 9px), name or email (truncate), chevron-down 14px muted |
| Menu | opens **up** (`side="top"`, align start), width 182px, items 13px, icons 16px muted |
| Menu items (SupportWire) | Account settings, Settings, Theme (submenu: Light, Dark, System, TUI), Help & support, separator, Sign out |
| Menu items (rmshelf) | Account, Settings, Theme (Light, Dark, System), Help, separator, Log out |

### 2.5 Top bar

SupportWire has **no global top bar**. The topbar jobs move as follows:

| rmshelf topbar today | Goes to |
|---|---|
| Search field | Sidebar header icon button + `⌘K` command palette (§3.17), scoped to files |
| `#topbar-actions` portal | Page header actions slot (§2.6) |
| Avatar menu | Sidebar footer user menu (§2.4) |
| `PasscodeResets` banner | Top of the floating panel, above the page header, as an inline alert |

### 2.6 Page header and content container (`SettingsPage` pattern)

| Part | Value |
|---|---|
| Header | `position: sticky; top: 0; z-index: 20`; bottom border transparent; on scroll (sentinel leaves view) becomes `.sw-glass` + `backdrop-filter: blur(4px)` + `border-color: var(--border)`; 180ms ease-out |
| Header inner | `max-width: 936px` (`max-w-6xl` = 72rem), centered, `padding: 13px 19.5px` (<640px) / `13px 26px` (>=640px), flex, space-between, gap 13px |
| Title | h1, 16.25px/600, -0.025em, truncate **(m)** |
| Description | 13px, `--muted-foreground`, margin-top 1.625px, truncate **(m)** |
| Actions | right side, gap 6.5px; hidden below 768px (move to a bottom bar) |
| Tabs row (optional) | under the title, same max-width/padding, padding-bottom 9.75px |
| Section chips (optional) | pill chips, 12px/500, `padding: 3.25px 9.75px`; active bg `foreground 10%`; scroll-spy |
| Content | `max-width: 936px; margin-inline: auto; padding: 26px 19.5px 91px` (>=640px: inline 26px) |
| Page header height | 110px with tabs **(m)** |

List pages (Files, Members) use the same header. Full-bleed views (document preview, screen share) skip the max-width.

### 2.7 Settings two-column pattern

`TwoColumnLayout sidebarWidth="w-56"`: sub-nav panel 182px + content panel, gap 6.5px, both floating panels.

| Part | Value |
|---|---|
| Sub-nav header | `padding: 9.75px 13px`, bottom hairline `border/30`; title 13px/600 tight; sub-label 11px muted (e.g. "Settings") |
| Search trigger | `padding: 9.75px 9.75px 3.25px`; button 26px tall, pill, 1px `--input`, bg `--background`, 12px muted, search icon 14px, `⌘K` kbd 18px pill `foreground 10%`, mono 10px |
| Nav | `padding: 4.875px 4.875px 9.75px`, scrolls |
| Flat link | pill, `padding: 4.875px 8.125px`, gap 8.125px, 12px; icon 16px; idle `foreground 80%`; hover/active bg `--accent`; active 500 |
| Group header | pill button, `padding: 7px 6.5px`, 12px/500 `foreground 80%`, chevron-right 14px muted, rotates 90deg when open (180ms) |
| Group children | `margin-inline-start: 8.125px; border-inline-start: 1px solid var(--sidebar-border); padding-inline-start: 6.5px`; links radius 8px, `padding: 4.875px 6.5px`, 12px, idle `foreground 70%` |
| Active child marker | 2px bar, `--primary`, pill, inset-block 4.875px, at `inset-inline-start: -8px` (sits on the guide line) |
| Collapsed group with active child | still shows the active child |

Settings content: stack of **Settings sections** with 19.5px gap.

| Part | Value |
|---|---|
| Section card | radius 14px, 1px `--border` (danger: `destructive 40%`), bg `--card` **(m)** |
| Grid | padding 19.5px (compact 13px); `grid-template-columns: minmax(0,260px) minmax(0,1fr)` at >=768px, else stacked; column gap 26px, row gap 13px |
| Left column | h2 13px/500 (danger: `--destructive`), description 12px muted, line-height 1.625 |
| Row | `padding-block: 13px` (compact 8.125px), first row no top, last row no bottom; label left / control right from 640px; label 13px/500, description 12px muted |
| Row icon (optional) | 19.5px square, radius 8px, bg `--secondary`, icon 12px muted |
| Footer | top border, `padding: 9.75px 19.5px`, actions right, gap 6.5px |
| Entrance | once: opacity 0→1, translateY 6px→0, blur 2px→0 |
| Unsaved changes bar | sticky bottom 9.75px, centered pill, bg `card 95%` + blur, `--shadow-elevated`, `padding: 4.875px 4.875px 4.875px 13px`; text 13px/500; ghost "Discard" + primary "Save all" (size sm); enters with zoom .95 + slide, 220ms `--ease-spring` |

### 2.8 Collapse, shortcuts, mobile

| Topic | SupportWire behavior | rmshelf decision |
|---|---|---|
| Whole-sidebar collapse | None in the app shell. (The unused shadcn `ui/sidebar` has `⌘B`, 16rem/3rem; ignore it.) | No collapse. |
| Section folds | Per section, persisted in localStorage | Same, for "Admin" only |
| `⌘K` / `Ctrl+K` | Opens command palette | Same (search files, jump to pages) |
| `?` | Keyboard shortcuts dialog (ignored in inputs) | Optional, port only if shortcuts exist |
| Mobile | None. Shell is desktop-only (fixed 240px). | Below 768px: hide aside, drop canvas padding to 0, panel radius 0, show a 22.75px icon button (lucide `panel-left`) in the page header that opens the sidebar in a **left Sheet** (§3.12), width 75% max 312px. This is an rmshelf addition. |

## 3. Components

All sizes px at 13px root. `(m)` = measured.

### 3.1 Button

Base: `display:inline-flex; align-items:center; justify-content:center; gap:6.5px; border-radius:9999px; font-size:11.375px; font-weight:500; white-space:nowrap; transition: color, background-color, border-color, transform 100ms ease-out; cursor:pointer`. `:active` scale .97. Disabled: opacity .5, no pointer events. Icon inside: 13px. Focus: border `--ring` + 3px ring.

| Variant | Background | Text | Border | Hover |
|---|---|---|---|---|
| default (primary) | `--primary` | `--primary-foreground` | none | `primary 90%` |
| secondary | `--secondary` | `--secondary-foreground` | none | `secondary 80%` |
| outline | `--background` (dark: `input 30%`) | inherit | 1px `--border` (dark: `--input`) | `--accent` (dark: `input 50%`) |
| ghost | transparent | inherit | none | `--accent` (dark: `accent 50%`) |
| destructive | `--destructive` (dark: `destructive 60%`) | white | none | `destructive 90%` |
| link | transparent | `--primary` | none | underline, offset 4px |

| Size | Height | Padding-inline | With leading icon |
|---|---|---|---|
| sm | 26px | 9.75px, gap 4.875px | 8.125px |
| default | 29.25px **(m)** | 13px **(m)** | 9.75px |
| lg | 32.5px | 19.5px | 13px |
| icon-sm / icon / icon-lg | 26 / 29.25 / 32.5 square | 0 | radius **8px** (not pill) |

Ghost icon buttons get `1px solid border/60` + `--background` fill (the "squircle").
Squircle icon button (`ICON_BTN`): 19.5 / 22.75 / 26px, radius 8px, `1px border/60`, bg `--background`, text muted, hover `--accent` + `--foreground`. Toggled: `border primary 30%`, bg `primary 10%`, text `--primary`.

### 3.2 Input

`height:29.25px; border-radius:9999px; border:1px solid var(--input); background:transparent; padding:4.875px 9.75px 0; font-size:11.375px; font-weight:500` **(m)**. Placeholder `--muted-foreground`. Dark bg `input 30%`. Focus: border `--ring` + 3px ring. Invalid: border `--destructive`, ring `destructive 20%` (dark 40%). Selection: bg `--primary`, text `--primary-foreground`. File input variant: `padding-block: 3.25px`, bg `--background`.

### 3.3 Textarea

Radius 8px (not pill), min-height 52px, auto-grow (`field-sizing: content`), `padding: 6.5px 9.75px`, 11.375px, same border/focus as input.

### 3.4 Select

Trigger: pill, 1px `--input`, transparent, `padding: 6.5px 9.75px`, height 29.25 (sm 26), 11.375px, gap 6.5px, chevron-down 13px at 50% opacity; placeholder muted; dark bg `input 30%`, hover `input 50%`.
Content: radius 10px, 1px border, bg `--popover`, offset 3.25px, viewport padding 3.25px, min-width = trigger.
Item: radius 6px, `padding: 4.875px 26px 4.875px 6.5px`, 11.375px, highlighted bg `--accent`, check 16px at inline-end 6.5px.

### 3.5 Switch

Track 26 × 14.95px **(m)**, pill, 1px transparent border; checked `--primary`, unchecked `--input` (dark `input 80%`). Thumb 13px circle, `--background` (dark: checked `--primary-foreground`, unchecked `--foreground`), slides `translateX(calc(100% - 2px))`, 180ms `--ease-spring`. Press scale .97.

### 3.6 Checkbox

13px square, radius 4px, 1px `--input` (dark bg `input 30%`); checked bg/border `--primary`, check icon 14px `--primary-foreground`; indeterminate shows a minus. Hit area 32.5px (invisible `::after`).

### 3.7 Tabs (segmented, pill)

List: `display:inline-flex; height:29.25px; border-radius:9999px; background:var(--muted); padding:3px; color:var(--muted-foreground)` **(m)**.
Trigger: pill, flex 1, `height: calc(100% - 1px)`, `padding: 3.25px 6.5px`, 11.375px/500, text `--foreground` (dark: muted); active bg `--background`, no shadow (dark: 1px `--input`, bg `input 30%`, text foreground). Press scale .97.

Settings variant (`SettingsTabs`, route tabs): grid of equal columns, max-width 364px, radius 10px, bg `muted 70%`, padding 1.625px, gap 1.625px; item 22.75px tall, radius 8px, 12px/500, icon 13px; active bg `--background` + `--shadow-sm`, idle muted, hover foreground.

### 3.8 Chips (filter pills, `PillTabs`)

Row: `padding: 8.125px 9.75px`, gap 4.875px, horizontal scroll. Chip: pill, 1px border, `padding: 3.25px 9.75px`, 9.75px/500. Active: `--border`, bg `--background`, `--foreground`. Idle: transparent border, bg `--secondary`, muted text, hover `--accent`. Count: 13px tall pill, 10px/600 tabular (active bg `foreground 10%`, idle `muted-foreground 15%`).

### 3.9 Badge

`display:inline-flex; gap:3.25px; border-radius:6px; border:1px solid; padding:1.625px 6.5px; font-size:9.75px; font-weight:500` (height 18.3px **(m)**), icon 9.75px. Variants: default = `--primary` bg, transparent border; outline = `--border`, `--foreground` text. Status badges: text `--status-*`, bg `--status-*-bg`.

### 3.10 Card

Radius 10px, 1px border, bg `--card`, `padding-block: 19.5px`, gap 19.5px, no shadow. Header/content/footer `padding-inline: 19.5px`. Title 600 leading 1. Description 11.375px muted.

### 3.11 Table

| Part | Value |
|---|---|
| Table | width 100%, 11.375px |
| Header row | bottom border |
| `th` | height 32.5px **(m)**, `padding-inline: 6.5px`, 500, `--foreground`, start-aligned, nowrap |
| `td` | padding 6.5px, row height 30.25px **(m)**, nowrap |
| Rows | 1px bottom border, last row none; hover cells `muted 50%`; selected `--muted`; 100ms |
| Checkbox column | padding-inline-end 0 |

Secondary text in cells (dates, sizes): `--muted-foreground`. Files list may keep a taller row for thumbnails (see §6), but borders, hover and type stay as above.

### 3.12 Dialog and Sheet

| Part | Dialog | Sheet |
|---|---|---|
| Overlay | `rgb(0 0 0 / 50%)`, opacity 0→1, 280ms ease-out (close ease-in) | same |
| Container | centered, `width: calc(100% - 26px)`, max 416px from 640px (`sm:max-w-lg`), radius 10px, 1px border, bg `--background`, padding 19.5px, gap 13px, no shadow | right (default) or left, full height, width 75%, max 312px from 640px, inline border, bg `--background`, gap 13px |
| Motion | scale .95→1 + opacity, 280ms ease-out / ease-in | translateX ±100% + opacity, 280ms |
| Header | gap 6.5px, centered below 640px, start-aligned above | same |
| Title | 14.625px/600, leading 1 | same |
| Description | 11.375px muted | same |
| Footer | column-reverse below 640px; row, end-aligned, gap 9.75px above | same |
| Close | top/end 13px, 70% opacity → 100% on hover, `x` icon 16px | same |

Confirm dialogs (delete, empty trash): same container, destructive button on the right, ghost/outline "Cancel" before it.

### 3.13 Dropdown menu

Content: radius 10px, 1px border, bg `--popover`, padding 4.875px, min-width 104px, max-height = available space. Animation: fade + zoom .95 + 8px slide from the trigger side (tw-animate default 150ms).
Item: radius 8px, `padding: 4.875px 6.5px`, gap 6.5px, 11.375px (shell menus use 13px), highlighted bg `--accent`, `:active` `accent 80%`, icon 13-16px muted. Destructive item: text `--destructive`, highlighted bg `destructive 10%` (dark 20%). Label: 11.375px/600, `padding: 4.875px 6.5px`. Separator: 1px `--border`, margin 3.25px -3.25px. Shortcut: margin-inline-start auto, 9.75px, `letter-spacing: .1em`, muted. Radio items show a check.

### 3.14 Tooltip

Bg `--foreground`, text `--background`, radius 8px, `padding: 4.875px 9.75px`, 9.75px, `text-wrap: balance`. Open: fade + zoom .98, 150ms ease-out. Close: 50ms. Delay 0ms (provider `delayDuration={0}`). Kbd inside tooltip: bg `background 20%`.

### 3.15 Toast (sonner, restyled)

Position **top-center**. Pill that hugs content: `width:max-content; max-width:416px; min-height:36px; padding:0 16px; gap:8px; border:0; border-radius:9999px; background: color-mix(in oklch, var(--popover) 80%, transparent); backdrop-filter: blur(12px); box-shadow: var(--shadow-toast); font-size:11.375px`. Title 500, one line, ellipsis. Icon side padding 12px. With action: inline-end padding 8px, action = 22.75px pill, `padding-inline: 9.75px`, 9.75px/500, `--primary`. With description: `padding-block: 10px; border-radius: 18px`, description muted. Icon colors: success `--status-success`, error `--destructive`, warning `--status-warning`, info `--status-info`. Entrance: icon scale .25→1 + blur 4→0 (200ms), text slides 6px (280ms). Stacked back toasts are hidden.
rmshelf: replace `react-toastify` bottom-left with this (react port: `sonner` for React, same CSS).

### 3.16 Skeleton

`background: var(--accent); border-radius: 8px; animation: pulse 2s cubic-bezier(.4,0,.6,1) infinite`. Nav skeleton rows: 28px, radius 8px.

### 3.17 Command palette (search)

Overlay transparent. Content: `.sw-glass`, `position:fixed; top:25%; inset-inline-start:50%; translate:-50%`; width `calc(100% - 26px)`, max 600px from 640px; radius 13px; 1px `rgb(255 255 255 / 8%)`; `--shadow-palette`; `backdrop-filter: blur(40px)`; padding 0; 280ms scale .95 + 8px drop + opacity.
Input row: 45.5px tall, bottom border, search icon 16.25px, text 13px, placeholder muted, `esc` kbd at inline-end (mono 10px, 1px border, bg `foreground 5%`).
Scope chips row (optional): `padding: 6.5px 9.75px`, chips pill `padding: 3.25px 8.125px`, 12px/500.
Group heading: `padding: 4.875px 6.5px`, 9.75px/500 muted. Item: radius 6px, `padding: 9.75px 6.5px`, gap 6.5px, 11.375px, icon 16.25px muted, selected bg `--accent`.

### 3.18 Empty state

| Part | Value |
|---|---|
| Container | flex column centered, gap 19.5px, radius 10px, 1px **dashed** `--border`, padding 19.5px (>=768px: 39px) **(m)** |
| Media | 32.5px square, radius 10px, bg `--muted`, icon 19.5px `--foreground` |
| Header | max-width 312px, gap 6.5px, centered |
| Title | 14.625px/500, -0.025em |
| Description | 11.375px, line-height 1.625, muted; links underlined, hover `--primary` |
| Content (actions) | max-width 312px, gap 13px |

### 3.19 Avatar, kbd, spinner, separator

- Avatar: 19.5px round default (shell uses 16.25px), image cover, fallback bg `--muted`, initials 9px.
- Kbd: height 16.25px, min-width 16.25px, radius 6px, bg `--muted`, `padding-inline: 3.25px`, 9.75px/500 muted, `font-family: var(--font-sans)`.
- Separator: 1px `--border`.
- Loading: inline spinner 14px in buttons; page-level uses skeletons, not spinners.

## 4. Theme switching

| Item | SupportWire | rmshelf port |
|---|---|---|
| Modes | light, dark, system, tui | light, dark, system (drop TUI) |
| Storage | `localStorage.theme` (default `system`) | `localStorage.theme`. On first load, migrate the old theme key once, then delete it. |
| Mechanism | class `.dark` on `<html>` (TUI adds `.tui`) | Switch from `data-theme` to `.dark`. Update `tokens.scss` `dark` mixin to `.dark` only. |
| System | `matchMedia('(prefers-color-scheme: dark)')` change listener while in system mode | same |
| No-flash | inline script in `<head>` before CSS (below) | replace the current inline script |
| Meta | `<meta name="color-scheme" content="light dark">`, `theme-color #ffffff` | keep both, set `theme-color` from the resolved theme |
| Reveal | circular `clip-path` reveal via View Transitions from the user-menu center, 280ms `cubic-bezier(0.16,1,0.3,1)`, on `::view-transition-new(root)`; root view-transition animations set to `none`; skipped on reduced motion or no support | same |
| UI | user menu → Theme submenu (radio items with sun/moon/monitor icons) | same (remove the `ThemeSwitch` segmented control from the avatar menu) |

```html
<script>(function(){var t=localStorage.getItem('theme');
if(t==='dark'||((!t||t==='system')&&matchMedia('(prefers-color-scheme: dark)').matches))
document.documentElement.classList.add('dark');})();</script>
```

```js
// reveal (port of theme-transition.svelte.ts)
function animateThemeTransition({ x, y }, apply) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !document.startViewTransition) return apply();
  const t = document.startViewTransition(apply);
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  t.ready.then(() => document.documentElement.animate(
    { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
    { duration: 280, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', pseudoElement: '::view-transition-new(root)' }));
}
```
```css
::view-transition-old(root), ::view-transition-new(root) { animation: none; mix-blend-mode: normal; }
```

## 5. Icons

SupportWire draws its nav with **Hugeicons** (`@skcript/eyeconicas-*`, a private Hugeicons build; stroke set for navigation, solid set in menus). Lucide (`@lucide/svelte`) is also installed but appears in only 8 files. rmshelf keeps **lucide** (`react-icons/lu` today, or `lucide-react`): it is public, already in the bundle and visually close. Use `strokeWidth={1.5}` everywhere to match the Hugeicons stroke.

Sizes: nav rows 14px, sidebar header buttons 16px, menu items 16px, section chevrons 12px, switcher/user chevrons 14px, buttons 13px, empty-state media 19.5px.

| rmshelf use | SupportWire glyph (Hugeicons) | lucide name |
|---|---|---|
| Home | Home01Icon | `house` |
| Files | Folder01Icon | `folder` |
| Pair a tablet | Tablet01Icon | `tablet-smartphone` |
| Screen share | ComputerIcon | `screen-share` |
| Admin section label | (text only) | none |
| Members | UserMultiple02Icon | `users` |
| Activity | Activity01Icon | `activity` |
| Settings | Settings01Icon | `settings` |
| Help | HelpCircleIcon | `circle-help` |
| Search | Search01Icon | `search` |
| Upload | Upload01Icon | `upload` |
| New folder | FolderAddIcon | `folder-plus` |
| Trash | Delete02Icon | `trash-2` |
| Restore | ArrowTurnBackwardIcon | `undo-2` |
| Download | Download01Icon | `download` |
| More actions | MoreHorizontalIcon | `ellipsis` |
| Account | UserIcon | `user` |
| Storage | HardDriveIcon | `hard-drive` |
| Integrations | PlugIcon | `plug` |
| Light / Dark / System | Sun02Icon / Moon02Icon / ComputerIcon | `sun` / `moon` / `monitor` |
| Log out | Logout05Icon | `log-out` |
| Dropdown chevron | ArrowDown01Icon | `chevron-down` |
| Group disclosure | ArrowRight01Icon | `chevron-right` |
| Back | ArrowLeft01Icon | `arrow-left` |
| Close | Cancel01Icon | `x` |
| Selected | Tick02Icon | `check` |
| Mobile sidebar | SidebarLeft01Icon | `panel-left` |
| PDF / EPUB / notebook | (file icons) | keep rmshelf `FileTypeIcon` |

## 6. Page mapping

| rmshelf page | SupportWire pattern | Notes |
|---|---|---|
| Login | `/login`: no shell, `min-height:100vh`, bg `--background`, centered column `max-width:400px`, `padding-inline:26px`, `padding-bottom:52px`; logo 29.25px, margin-bottom 22.75px; title 16.25px/600 centered; subtitle 11.375px muted, margin-top 4.875px; pill inputs, full-width primary button | No card. No canvas. |
| Home | `ContentLayout` (one floating panel) + page header ("Home", description) + Card grid for recent files / device status | Use cards (§3.10), not a hero |
| Files: shell | `TwoColumnLayout`: folder tree in a `CollapsibleSidebar` panel (width 234px, persisted), list in the main panel | Tree rows reuse nav-row styles (§2.3) inside the panel |
| Files: list | Page header (folder name as title, item count as description, actions: New folder, Upload) + Table (§3.11) | Breadcrumb above title, 12px muted, chevron-right separators |
| Files: grid | Card tiles, radius 10px, 1px border, bg `--card`; hover bg `--accent` | Keep list/grid toggle as segmented Tabs (§3.7, icon-only) |
| Files: preview | Right Sheet (§3.12) widened to max 520px, or full panel for reading | Header = file name + actions (Download, Delete) |
| Files: trash | Tree node "Trash" at the bottom of the tree + same Table; restore/delete actions; "Empty trash" destructive button | Empty state: "Trash is empty." |
| Files: modals (new folder, rename, move, delete) | Dialog (§3.12) with input + footer buttons | Confirm uses destructive variant |
| Files: search results | Command palette for quick jump; full results reuse the Table | |
| Files: empty folder | Empty state (§3.18) | Media icon `folder-open` |
| Pair | `ContentLayout` + page header + a Settings-section card holding the pairing code; code in mono 26px | Steps as SettingsRows |
| Screen share | `ContentLayout`, full-bleed (no max-width), header with Start/Stop | Stream sits in a 10px-radius bordered frame |
| Admin › Members | Page header ("Members", actions: Invite) + Tabs row (Members, Activity) + Table; user detail in Dialog | Role as outline badge |
| Admin › Activity | Same header and tabs; Table with time column muted, actor avatar 19.5px | |
| Settings shell | `TwoColumnLayout sidebarWidth=182px` + `SettingsSidebar` (§2.7) | Links: Account, Storage, Integrations (flat links with icons) |
| Settings › Account | `SettingsPage` + Settings sections: Profile, Password, Two-factor, Danger zone (`danger`) | Save via unsaved-changes bar |
| Settings › Storage | Settings section "Storage" with SettingsRows; migration progress as a status badge + inline progress | |
| Settings › Integrations | Settings section with one row per integration; Dialog for setup | |
| Help | Not a page in SupportWire. Help sits in the user menu and the switcher menu (external link) | Keep the GitHub link, open in new tab |
| 404 | `+error.svelte`: no shell chrome, centered `max-width:360px`, logo 32.5px, status code in mono 19.5px/600 at `muted-foreground 30%`, title 16.25px/600, short line, primary pill "Go home" | |

## 7. Do not port

| SupportWire feature | Why | rmshelf slot instead |
|---|---|---|
| Workspaces, products (orgs), workspace switcher, org badges | rmshelf has one server | Switcher slot = rmshelf logo + server name |
| Inbox views, counts by view, "Closed" fold, teammates, groups, pinned | Support-desk features | Plain nav rows; count pill only where useful (e.g. trash count) |
| New conversation button | n/a | Upload button |
| Notifications popover | n/a | none |
| AI assistant, Kal orb, beam frame, Pulse theme | n/a | none |
| TUI (Tokyo Night) theme | extra mode | Light, Dark, System only |
| Messenger help widget | n/a | Help = GitHub link |
| Onboarding checklist, settings hub tiles, category colors | n/a | none |
| Chat bubbles, note/internal colors | n/a | none |
| Paraglide i18n, RTL locales | rmshelf is English-only | Still write logical CSS properties |

## 8. Copy and tone (brand voice → UI strings)

| Rule | Example |
|---|---|
| Sentence case everywhere: titles, buttons, menu items, tabs | "New folder", "Pair a tablet", "Empty trash" (not "New Folder") |
| Buttons are 1-3 words, verb first | "Upload", "Save all", "Log out" |
| No exclamation marks, no ALL CAPS, no emoji | "Uploaded." not "Uploaded!" |
| Say "you/your", not "we" | "Your files sync when the tablet is online." |
| Errors: calm, say how to fix, no blame, no "Oops" | "That didn't work. Check your connection and try again." |
| Empty states: state the fact, then the next step | "No files yet. Upload a PDF or EPUB, or pair a tablet." |
| Declarative, no hedging | "rmshelf syncs your notes." not "rmshelf can help you sync" |
| Cut every word that does not earn its place | "Delete 3 files?" not "Are you sure you want to delete these 3 files?" |
| Tooltips: label plus shortcut, no sentence | "Search ⌘K" |
| Toasts: past tense, one line | "Moved to Trash." with action "Undo" |

## 9. Delta from current rmshelf (for the implementer)

| Area | rmshelf today | Target |
|---|---|---|
| Font | Hanken Grotesk, 14px base | Inter (or system), 13px root |
| Ink / primary | `#050505` black pills, lime CTA | Blue `--primary`, neutral greys, no lime |
| Navigation | 72px icon rail with labels under icons + 228px tree | 240px text sidebar with 14px icons |
| Top bar | 72px bar with search + avatar | none: search in sidebar + `⌘K`, user in sidebar footer |
| Content frame | flat page on white | floating panel (13px radius, hairline) on a warm canvas |
| Buttons | 12px-radius rects, 32-40px | pills, 29.25px |
| Inputs | 12px radius, 40px | pills, 29.25px |
| List rows | 48px | 30.25px (table) |
| Popovers | radius 16, shadow | radius 10, border, no shadow |
| Toasts | react-toastify bottom-left | sonner pill, top-center |
| Theme | `data-theme` + the old theme key key | `.dark` class + `theme` key + reveal |
| Motion | 140ms `cubic-bezier(.2,.8,.2,1)` | 100/180/280ms, ease-out, press scale .97 |

## 10. Open questions

- **Q1 Font.** Brand docs say Inter. The webapp ships the system stack (SF Pro on Mac). Inter gives the documented brand. The system stack gives the exact pixels of the live app. This spec defaults to Inter.
- **Q2 Mobile.** SupportWire has no mobile shell. §2.8 proposes a left Sheet below 768px.
- **Q3 react-bootstrap.** Restyle its Modal/Dropdown to §3, or replace with Radix primitives. Radix matches the Bits UI behavior closely (same model as shadcn).
