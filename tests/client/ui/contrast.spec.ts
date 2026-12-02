import { readFileSync } from 'node:fs'
import { test } from '@japa/runner'

/**
 * The muted text of the inbox (a snooze time inside a hovered snooze option, a "Snoozed
 * until" line, relative times) against the backgrounds it sits on, in both stylesheets:
 * WCAG AA asks 4.5:1 for small text. Colors are computed from OKLCH as CSS does.
 */

type Oklch = [l: number, c: number, h: number]

const toOklab = ([l, c, h]: Oklch): [number, number, number] => [
  l,
  c * Math.cos((h * Math.PI) / 180),
  c * Math.sin((h * Math.PI) / 180),
]

/** Relative luminance (WCAG) of an OKLab color, through linear sRGB (clamped to the gamut). */
function luminance([L, a, b]: [number, number, number]): number {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  const r = clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)
  const g = clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)
  const bl = clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl
}

const contrast = (x: [number, number, number], y: [number, number, number]) => {
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p)
  return (hi + 0.05) / (lo + 0.05)
}

/** `color-mix(in oklab, x p%, y)`. */
const mix = (x: [number, number, number], p: number, y: [number, number, number]) =>
  x.map((v, i) => v * p + y[i] * (1 - p)) as [number, number, number]

// shadcn/ui's default palette (base color neutral), light and dark.
const SHADCN = {
  light: {
    'foreground': [0.145, 0, 0],
    'muted-foreground': [0.556, 0, 0],
    'accent': [0.97, 0, 0],
    'muted': [0.97, 0, 0],
    'popover': [1, 0, 0],
    'background': [1, 0, 0],
  },
  dark: {
    'foreground': [0.985, 0, 0],
    'muted-foreground': [0.708, 0, 0],
    'accent': [0.269, 0, 0],
    'muted': [0.269, 0, 0],
    'popover': [0.205, 0, 0],
    'background': [0.145, 0, 0],
  },
} satisfies Record<string, Record<string, Oklch>>

// Tailwind's colors that theme.css uses for the same spots.
const TAILWIND: Record<string, Oklch> = {
  'gray-600': [0.446, 0.03, 256.802],
  'gray-100': [0.967, 0.003, 264.542],
  'zinc-400': [0.705, 0.015, 286.067],
  'zinc-800': [0.274, 0.006, 286.033],
  'zinc-900': [0.21, 0.006, 285.885],
  'white': [1, 0, 0],
}

test.group('Contrast of the muted inbox text', () => {
  // Fails if shadcn.css maps the inbox's muted text to `--muted-foreground` as it is: on
  // the hovered snooze option (`--accent`) in light mode it measures 4.34:1, under AA.
  test('the shadcn mapping reaches 4.5:1 on accent, muted and the surfaces', ({ assert }) => {
    const css = readFileSync('shadcn.css', 'utf8')
    const mapping = /--color-inbox-muted-foreground:\s*([^;]+);/
      .exec(css)![1]
      .replace(/\s+/g, ' ')
      .replace(/\( /g, '(')
      .replace(/ \)/g, ')')
      .trim()
    const mixed =
      /^color-mix\(in oklab, var\(--muted-foreground\) (\d+)%, var\(--foreground\)\)$/.exec(mapping)
    const share = mixed ? Number(mixed[1]) / 100 : 1
    for (const [mode, palette] of Object.entries(SHADCN)) {
      const text = mix(toOklab(palette['muted-foreground']), share, toOklab(palette.foreground))
      for (const spot of ['accent', 'muted', 'popover', 'background'] as const) {
        const ratio = contrast(text, toOklab(palette[spot]))
        assert.isAtLeast(ratio, 4.5, `${mode} on --${spot}: ${ratio.toFixed(2)}`)
      }
    }
  })

  // Fails if theme.css's own muted text falls under 4.5:1 on its hover or surface.
  test("theme.css's defaults reach 4.5:1 in the same spots", ({ assert }) => {
    const css = readFileSync('theme.css', 'utf8')
    const tokens = [
      ...css.matchAll(/--color-inbox-(muted-foreground|control-hover|surface):\s*([^;]+);/g),
    ]
    const color = (value: string): Oklch =>
      value === '#ffffff' ? TAILWIND.white : TAILWIND[/var\(--color-([a-z]+-\d+)\)/.exec(value)![1]]
    // Light first, then dark, in the order of the file.
    const light = Object.fromEntries(tokens.slice(0, 3).map(([, k, v]) => [k, color(v)]))
    const dark = Object.fromEntries(tokens.slice(3, 6).map(([, k, v]) => [k, color(v)]))
    for (const [mode, t] of Object.entries({ light, dark })) {
      for (const spot of ['control-hover', 'surface']) {
        const ratio = contrast(toOklab(t['muted-foreground']), toOklab(t[spot]))
        assert.isAtLeast(ratio, 4.5, `${mode} on ${spot}: ${ratio.toFixed(2)}`)
      }
    }
  })
})
