import colors from 'tailwindcss/colors'
import plugin from 'tailwindcss/plugin'
import defaultTheme from 'tailwindcss/defaultTheme'

/**
 * Theme-aware palette.
 *
 * Every neutral (`slate-*`, `white`) and accent colour class resolves to a CSS variable, so the
 * same markup renders in the dark theme or the light theme depending on <html data-theme>.
 *  - slate: dark surfaces/light text in dark mode, inverted (light surfaces/dark text) in light mode
 *  - white: text/hairline colour — white in dark mode, ink in light mode
 *  - accents: light shades (100–400) darken and deep shades (800–950) lighten in light mode,
 *    so text like `text-cyan-300` and tints like `bg-cyan-950/40` stay readable on white
 *  - onaccent: always white, for text and knobs on solid accent backgrounds
 */

const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]

const SLATE_DARK = {
  50: '#f8f9fb', 100: '#eef0f4', 200: '#dde1e9', 300: '#c0c6d2', 400: '#99a2b3', 500: '#7f899c',
  600: '#5c6679', 700: '#2f3644', 800: '#1f242f', 900: '#14181f', 950: '#0c0e13'
}
const SLATE_LIGHT = {
  50: '#0c0e13', 100: '#14181f', 200: '#212733', 300: '#3a4352', 400: '#525c6d', 500: '#646e80',
  600: '#8791a2', 700: '#d0d5de', 800: '#e5e8ee', 900: '#ffffff', 950: '#f5f6f9'
}

/** Brand blue. It fills the `cyan` scale, which is the panel's accent class everywhere. */
const BRAND = {
  50: '#eff3ff', 100: '#dce5ff', 200: '#c0d0ff', 300: '#a3baff', 400: '#7b9dff', 500: '#4f7bff',
  600: '#3462ee', 700: '#274dcb', 800: '#223f9f', 900: '#1d3274', 950: '#141f45'
}
const SCALES = { ...colors, cyan: BRAND }

const ACCENTS = ['cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'pink', 'rose', 'red', 'orange', 'amber', 'yellow', 'green', 'emerald', 'teal']
const ACCENT_LIGHT_SHADE = { 50: 900, 100: 800, 200: 800, 300: 700, 400: 600, 500: 500, 600: 600, 700: 700, 800: 200, 900: 100, 950: 50 }

const rgb = (hex) => {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16)
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`
}
const v = (name) => `rgb(var(--c-${name}) / <alpha-value>)`

function scale(name) {
  return Object.fromEntries(SHADES.map((s) => [s, v(`${name}-${s}`)]))
}

function themeVars(mode) {
  const vars = {}
  for (const s of SHADES) vars[`--c-slate-${s}`] = rgb((mode === 'light' ? SLATE_LIGHT : SLATE_DARK)[s])
  for (const a of ACCENTS) {
    for (const s of SHADES) vars[`--c-${a}-${s}`] = rgb(SCALES[a][mode === 'light' ? ACCENT_LIGHT_SHADE[s] : s])
  }
  vars['--c-white'] = mode === 'light' ? rgb('#101828') : '255 255 255'
  vars['--c-accent'] = rgb(BRAND[600])
  vars['--c-accent-hover'] = rgb(mode === 'light' ? BRAND[700] : '#4570f5')
  return vars
}

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    screens: { xs: '480px', ...defaultTheme.screens },
    extend: {
      colors: {
        slate: scale('slate'),
        white: v('white'),
        onaccent: '#ffffff',
        accent: { DEFAULT: v('accent'), hover: v('accent-hover') },
        // Mail screens: variables in index.css (.gm), one set per theme
        gm: Object.fromEntries(['bg', 'surface', 'text', 'sub', 'line', 'read', 'hover', 'search', 'active', 'onactive', 'compose', 'oncompose', 'primary', 'onprimary', 'star', 'danger', 'dangerbg', 'ok', 'okbg', 'warn', 'warnbg', 'bar'].map((n) => [n, `var(--gm-${n})`])),
        ...Object.fromEntries(ACCENTS.map((a) => [a, scale(a)])),
        brand: {
          50: '#f0f9ff',
          100: '#e0f2fe',
          500: '#0ea5e9',
          600: '#0284c7',
          700: '#0369a1'
        }
      },
      spacing: {
        4.5: '1.125rem',
        8.5: '2.125rem'
      },
      fontFamily: {
        gm: ['"Google Sans"', 'Roboto', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        sans: ['Geist', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono"', '"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace']
      }
    }
  },
  plugins: [
    plugin(({ addBase }) => {
      addBase({
        ':root, [data-theme="dark"], .theme-dark': themeVars('dark'),
        '[data-theme="light"]': themeVars('light')
      })
    })
  ]
}
