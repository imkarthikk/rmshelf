# rmshelf UI design tokens (Dropbox web reference)

Measured from dropbox.com/home in Chrome, 2026-12-03. Tokens live in `src/tokens.scss`.

- **Type**: Dropbox uses Atlas Grotesk (licensed). We use Hanken Grotesk Variable (OFL, bundled). Base 14px/400, UI labels 15px/500 with 0.3px tracking, page title ~28px/500, chips 14px, small buttons 13px.
- **Color**: ink #050505, surface #fff, cream #f7f5f2 (text on black), panel #f3f4f5, wash rgba(179,180,196,.12) (chips, secondary buttons, row hover), hover #efefef, line rgba(0,0,0,.14), blue #0061fe, lime CTA #b4dc19, maroon #9b0032. Dark mode inverts ink/surface.
- **Buttons**: primary = black pill-rect, cream text, radius 12, height 32-40. Secondary = wash bg, ink text, radius 12, 40h. CTA = lime. Chips = wash, radius 999, 32h. Search = 1px line border, radius 12, 40h.
- **Layout**: 72px icon rail (icon over 12px label, active = wash rounded square) + 228px tree panel (panel bg #f3f4f5 over a hairline) + main. Main: top bar (New, search, actions, avatar) then title row, chips, list/grid toggle, table.
- **List**: row 48px, 1px hairline between rows, no zebra, header "Name ↑" / "Last modified", checkbox column, hover = wash.
- **Grid**: 3-up tiles, bg panel, radius 8, big centered file icon, name + small icon under tile.
- **Popovers**: radius 16, shadow-pop, 12px item radius, check on selected.
- **Motion**: 140ms cubic-bezier(.2,.8,.2,1), color/bg/transform only.
