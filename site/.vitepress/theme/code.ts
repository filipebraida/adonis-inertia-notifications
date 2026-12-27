import type { ThemeRegistration } from 'shiki'

const theme = (
  type: 'light' | 'dark',
  color: { text: string; soft: string; accent: string; string: string }
): ThemeRegistration => ({
  name: `docs-${type}`,
  type,
  colors: { 'editor.foreground': color.text, 'editor.background': '#00000000' },
  settings: [
    { settings: { foreground: color.text } },
    {
      scope: ['comment', 'punctuation.definition.comment'],
      settings: { foreground: color.soft },
    },
    {
      scope: [
        'keyword',
        'storage',
        'constant.language',
        'entity.name.tag',
        'support.class.component',
      ],
      settings: { foreground: color.accent },
    },
    { scope: ['keyword.operator'], settings: { foreground: color.text } },
    { scope: ['string', 'constant.numeric'], settings: { foreground: color.string } },
    {
      scope: ['markup.inserted'],
      settings: { foreground: color.accent },
    },
    {
      scope: ['markup.deleted'],
      settings: { foreground: color.string },
    },
  ],
})

/** The colours of code. The rest of the look is in style.css. */
export const codeTheme = {
  light: theme('light', {
    text: '#18201b',
    soft: '#5c6862',
    accent: '#1e4e25',
    string: '#7a5200',
  }),
  dark: theme('dark', { text: '#eef2ef', soft: '#9aa69f', accent: '#93cda0', string: '#f0cf72' }),
}
