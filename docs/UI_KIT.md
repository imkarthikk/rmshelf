# UI kit

Shared primitives for the SupportWire shell port. Spec: [SHELL_SPEC.md](SHELL_SPEC.md) §3.
Import everything from `src/components/ui` (for example `import { Button, toast } from "../../components/ui"`).
Behavior comes from Radix. Styles live in `src/components/ui/ui.module.scss` and use only tokens from `src/tokens.scss`.

See every primitive in every state: run `pnpm dev` and open `/__kit` (dev builds only).
`API_TARGET=http://localhost:<port> pnpm dev` points the dev proxy at your own server.

## Primitives

| Primitive | Main props | Notes |
|---|---|---|
| `Button` | `variant` primary, secondary, outline, ghost, destructive, link · `size` sm, default, lg, icon, icon-sm, icon-lg · `busy` · `asChild` | Pill, 29.25px default. Icon sizes are 8px squares. Ghost icon buttons are the hairline "squircle". Icon-only needs `aria-label`. |
| `Spinner` | `className` | 14px, for inline loading only. Pages use `Skeleton`. |
| `Input` | native input props, `aria-invalid` | Pill, 29.25px. |
| `Textarea` | native textarea props | 8px radius, grows with content. |
| `Field` | `label`, `hint`, `error`, one control as child | Wires `id`, `aria-describedby`, `aria-invalid`. `error` replaces `hint`. |
| `Select` | `options` [{value, label, disabled}], `value`, `onValueChange`, `placeholder`, `size` sm | Radix Select, pill trigger. |
| `Switch` | `checked`, `onCheckedChange`, `disabled` | 26 × 14.95px. Needs a label. |
| `Checkbox` | `checked` true, false, "indeterminate" · `onCheckedChange` · `label` | 13px, 32.5px hit area. |
| `Tabs`, `TabsContent` | `tabs` [{value, label, icon}], `value`/`defaultValue`, `onValueChange`, `aria-label` | Pill segmented tabs with panels. |
| `SegmentedControl` | `options` [{value, label, icon}], `value`, `onValueChange`, `iconOnly`, `aria-label` | Same look, for a value pick without panels (list/grid, theme). Never clears. |
| `Badge` | `variant` default, secondary, outline, destructive, info, success, warning, neutral | 18.3px, 6px radius. Role = outline. |
| `Count` | `value` | Blue count pill, `99+` cap, hidden at 0. |
| `Card` + `CardHeader`, `CardTitle`, `CardDescription`, `CardAction`, `CardContent`, `CardFooter` | `className` | 10px radius, hairline, no shadow. |
| `Table`, `tableMuted` | plain `thead`/`tbody`/`tr`/`th`/`td` inside | 32.5px header, 30.25px rows. Selected row: `data-state="selected"`. Dates and sizes: `className={tableMuted}`. |
| `Skeleton` | `className`, `style` | Pulse block, 8px radius. |
| `EmptyState` | `icon` (lucide), `title`, children = copy, `action` | ONE structure for every empty state. Copy: the fact, then the next step. |
| `Avatar` | `name`, `src`, `size` px (19.5 default, 16.25 in the shell) | Initials fallback. |
| `Kbd` | children | `⌘K` chips. |
| `Banner` | `variant` info, success, warning, error · `title` · children · `action` | Inline alert (passcode resets, storage moves). |
| `Dialog` | `open`, `onOpenChange`, `title`, `description`, `footer`, `trigger` | 416px max, 280ms scale-in. Close button built in. |
| `Sheet` | Dialog props + `side` right (default) or left | 75% width, 312px max. Mobile sidebar = `side="left"`. |
| `FormDialog` | `title`, `description`, `submitLabel`, `onSubmit`, `busy`, `disabled`, `destructive`, `<Field>` children | The unified form dialog. See the rules below. |
| `ConfirmDialog` | FormDialog props, `confirmLabel` (default "Delete") | Destructive confirm. Title is the question: "Delete 3 files?". |
| `DropdownMenu` + `MenuItem`, `MenuLabel`, `MenuSeparator`, `MenuRadioGroup`, `MenuRadioItem`, `MenuSub` | `trigger`, `align`, `side` · item: `icon`, `shortcut`, `danger`, `onSelect` | 10px radius, 13px items, 16px icons. |
| `Popover` | `trigger`, `align`, `side` | Same surface as menus, 13px padding. |
| `Tooltip` | `label`, `shortcut`, `side` | No delay. Label plus shortcut, no sentence. |
| `toast` | `toast(msg, opts)`, `.success`, `.error`, `.warning`, `.info`, `.promise(p, {pending, success, error})`, `.dismiss` · opts: `{ action: {label, onClick}, autoClose }` | Blurred pill, top center. Same call shape as react-toastify: swap the import, nothing else. Mounts itself, no `<Toaster/>` needed. |
| `PageHeader` | `title`, `lede`, `actions`, `tabs`, `leading` | The ONE page title pattern. Sticky, glass once content scrolls under it. |
| `PageContainer` | `full` | 936px max, centered, padding 26 / 19.5-26 / 91px. `full` = full-bleed. |
| `cn` | class names | Joins truthy class names. |
| `useTheme`, `setTheme` | `[theme, setTheme, resolved] = useTheme()` · `setTheme(t, eventOrPoint)` | Light, dark, system. Passing the click event starts the circular reveal from that element. |

## Rules for pages

- **Title:** every page uses `PageHeader` inside `PageContainer`'s column. Do not write your own h1. The title, the lede and the content share one left edge and one max width.
- **Form dialog:** title (what happens, "New folder"), optional description (one line), fields stacked with `Field`, footer `Cancel` then the primary. Enter submits.
- **Button labels:** sentence case, 1-3 words, verb first. The primary label names the action: "Create folder", "Rename", "Move", "Delete", "Save". Never "OK", "Submit" or "Yes".
- **Empty states:** `EmptyState` only. Icon, title (the fact), copy (the next step), at most one button.
- **Toasts:** past tense, one line, no exclamation marks: "Moved to Trash." with action "Undo".
- **Icons:** lucide-react with `strokeWidth={1.5}`. Map in SHELL_SPEC §5.
- **Tokens:** use the new names (`--foreground`, `--muted-foreground`, `--border`, `--primary`, ...). The old names in `tokens.scss` (`--ink`, `--surface`, `--blue`, ...) are deprecated aliases. Delete each one once no page uses it.
