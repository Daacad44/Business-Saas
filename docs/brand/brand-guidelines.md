# Daljir One — brand guidelines

The official logo is `daljir-one-logo.png` (the D mark with a rising arrow,
the wordmark **Daljir One**, and the slogan *One Platform. Every Business.*).
Every Daljir One product surface uses it: daljirone.com, the web app, the
admin console, favicons, app icons and link previews.

![Daljir One logo](./daljir-one-logo.png)

## Colours

Taken from the logo. In code they are CSS variables in each app's
`src/app/globals.css` and Tailwind colours of the same name.

| Token | Hex | Where it comes from | Use |
|---|---|---|---|
| `navy` | `#000922` | Logo background | Sidebar, dark surfaces, app icon tile, browser theme colour |
| `brand` | `#0757F8` | The D | Primary buttons, links, active navigation, focus rings |
| `brand-dark` | `#0037C6` | Shadow of the D | Hover and pressed states |
| `accent` | `#0183FD` | "One" in the wordmark | "One" in the wordmark; text only on navy or at large sizes |
| `cyan` | `#01B6FB` | Lines beside the slogan | Decorative lines and highlights |
| `canvas` | `#F4F7FC` | — | App background |
| `paper` | `#FFFFFF` | — | Cards and dialogs |
| `ink` | `#0A1433` | — | Body text |
| `muted` | `#56627D` | — | Secondary text |
| `line` | `#DCE3EF` | — | Borders |

Contrast (WCAG): `brand` on white 5.6:1, `accent` on navy 5.3:1, `ink` on
canvas 16.9:1, `muted` on canvas 5.7:1. `accent` on white is 3.7:1, so on
light backgrounds it is used only for the wordmark (large bold text).

Status colours (success, warning, danger, the orange 61–90 day bucket) are
Tailwind's emerald, amber, red and orange, not brand colours.

## Type

- Headings and the wordmark: **Montserrat**, semibold (600) / bold (700).
- Body text: **Figtree**.

## Logo files

| File | Use |
|---|---|
| `public/brand/daljir-one-logo.png` | Full logo on navy: marketing pages, documents |
| `public/brand/daljir-one-mark.png` | D mark on its navy tile (rounded): app headers via `<BrandLogo />` |
| `public/brand/og-image.png` | Link previews (1200 × 630) |
| `public/brand/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | App icons |
| `src/app/favicon.ico`, `icon.png`, `apple-icon.png` | Browser and home-screen icons |

In the apps, always use the `BrandLogo` component
(`src/components/brand-logo.tsx`): `tone="onDark"` on navy, `tone="onLight"`
on light backgrounds. It shows the mark and the wordmark as live text, so it
stays sharp at every size and is read correctly by screen readers.

## Rules

- Do not recolour, stretch, rotate or add effects to the mark.
- The mark always sits on its navy tile; the logo has glows that only work on navy.
- Keep clear space around the mark of at least a quarter of its height.
- Write the name as **Daljir One** (two words, capital D and O).
- The slogan is *One Platform. Every Business.* (Somali UI: *Hal Nidaam. Ganacsi Kasta.*).
