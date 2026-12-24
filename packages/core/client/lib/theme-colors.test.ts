import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TOAST_COLORS } from '@tinycld/core/client/internal/components/toast-colors'
import { COLOR_THEMES } from '@tinycld/core/client/internal/lib/color-themes'
import { relativeLuminance } from '@tinycld/core/shared/lib/color-utils'
import { describe, expect, it } from 'vitest'

// Every name in the theme color type must be a --color-* in global.css.
// The type alone cannot catch a missing one: `bg-danger-soft` and
// useThemeColor('danger-soft') compile, then render no color on web and
// native. That is how the error box in FormErrorSummary lost its tint.

// Names in the type that nothing uses yet and global.css does not define.
// This list may only get shorter: define a name before you use it, then
// remove it here.
const NOT_DEFINED_YET = new Set([
    'surface-foreground',
    'surface-hover',
    'overlay',
    'segment',
    'segment-foreground',
    'separator',
    'focus',
    'default',
    'default-foreground',
    'background-secondary',
    'background-tertiary',
    'background-inverse',
    'default-hover',
    'accent-hover',
    'success-hover',
    'warning-hover',
    'danger-hover',
    'field-hover',
    'field-focus',
    'field-border-hover',
    'field-border-focus',
    'surface-tertiary',
    'on-surface',
    'on-surface-foreground',
    'on-surface-hover',
    'on-surface-focus',
    'on-surface-secondary',
    'on-surface-secondary-foreground',
    'on-surface-secondary-hover',
    'on-surface-secondary-focus',
    'on-surface-tertiary',
    'on-surface-tertiary-foreground',
    'on-surface-tertiary-hover',
    'on-surface-tertiary-focus',
    'separator-secondary',
    'separator-tertiary',
    'border-secondary',
    'border-tertiary',
])

const repoRoot = join(import.meta.dirname, '..', '..', '..', '..')

function typeColorNames(): string[] {
    const source = readFileSync(join(import.meta.dirname, 'use-app-theme.ts'), 'utf8')
    const start = source.indexOf('type BuiltInThemeColor')
    const end = source.indexOf('export type AppThemeColor')
    return [...source.slice(start, end).matchAll(/\|\s*'([a-z0-9-]+)'/g)].map(m => m[1])
}

const css = readFileSync(join(repoRoot, 'global.css'), 'utf8')

function colorNames(text: string): Set<string> {
    return new Set([...text.matchAll(/--color-([a-z0-9-]+)\s*:/g)].map(m => m[1]))
}

// One block of global.css, from its opening line to its closing brace.
function cssBlock(marker: string): string {
    const start = css.indexOf(marker)
    return css.slice(start, css.indexOf('\n}', start))
}

// The values of a token in one mode: the base, then the color themes that change it.
function valuesOf(mode: string, token: string): string[] {
    const blocks = [...css.matchAll(new RegExp(`@variant ${mode} \\{([^}]*)\\}`, 'g'))]
    const value = new RegExp(`--${token}: ([^;]+);`)
    const values = blocks.flatMap(([, block]) => block.match(value)?.[1] ?? [])
    if (values.length === 0) throw new Error(`no ${mode} value of --${token}`)
    return values
}

function luminance(value: string): number {
    if (value.startsWith('#')) return relativeLuminance(value)
    const hex = value.split(' ').map(part => Number(part).toString(16).padStart(2, '0'))
    return relativeLuminance(`#${hex.join('')}`)
}

function contrast(one: string, other: string): number {
    const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b)
    return (light + 0.05) / (dark + 0.05)
}

const SURFACES = [
    'background',
    'surface',
    'card',
    'popover',
    'surface-secondary',
    'secondary',
    'accent',
    'unread-background',
    'sidebar-background',
]
// `muted` is no surface: it is a middle gray in both modes, and no color of a brand can be read on it
const TEXT_ON: [text: string, surfaces: string[]][] = [
    ['muted-foreground', SURFACES],
    // The color of `link`, which each color theme changes
    ['accent-foreground', SURFACES],
    ['field-placeholder', ['field-background', 'background', 'surface', 'card', 'popover']],
    ['rail-text', ['rail-background']],
]
const TEXTS = ['light', 'dark'].flatMap(mode =>
    TEXT_ON.flatMap(([text, surfaces]) => surfaces.map(surface => ({ mode, text, surface })))
)

describe('theme colors', () => {
    it('defines every color name the type offers, except the listed ones', () => {
        const defined = colorNames(css)
        const missing = typeColorNames().filter(n => !defined.has(n) && !NOT_DEFINED_YET.has(n))
        expect(missing).toEqual([])
    })

    it('keeps the not-defined list honest: a defined name leaves it', () => {
        const defined = colorNames(css)
        expect([...NOT_DEFINED_YET].filter(n => defined.has(n))).toEqual([])
    })

    // A nested .light/.dark scope re-derives each --color-*, or the scope
    // keeps the root theme's resolved value (see global.css).
    it('re-derives every @theme color in the .light/.dark scopes', () => {
        const scoped = colorNames(cssBlock('.light,\n.dark {'))
        const themed = colorNames(cssBlock('@theme static {'))
        expect([...themed].filter(n => !scoped.has(n))).toEqual([])
    })

    // WCAG AA for text of a normal size
    it.each(TEXTS)('gives $text a contrast of 4.5 on $surface in $mode mode', texts => {
        // Each theme changes `accent` and `accent-foreground` together
        const [colors, surfaces] = [texts.text, texts.surface].map(name =>
            valuesOf(texts.mode, name)
        )
        const count = Math.max(colors.length, surfaces.length)
        for (let theme = 0; theme < count; theme++) {
            const [text, surface] = [colors[theme] ?? colors[0], surfaces[theme] ?? surfaces[0]]
            expect(contrast(text, surface), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5)
        }
    })

    // Its icon and its action. The test above has the contrast of each such color in each theme
    it('gives an `info` message a color for text on its card, and not a fill', () => {
        const [, surfaces = []] = TEXT_ON.find(([text]) => text === TOAST_COLORS.info) ?? []
        expect(surfaces).toContain('surface-secondary')
    })

    it('makes a link from the text color of the accent, and not from the fill', () => {
        const link = '--color-link: rgb(var(--accent-foreground));'
        expect(css.split(link)).toHaveLength(3)
    })

    // Native takes the themes from color-themes.ts, and the web from global.css
    it.each(['light', 'dark'] as const)('has the same color themes for native in %s mode', mode => {
        for (const token of ['primary', 'accent', 'accent-foreground']) {
            const native = COLOR_THEMES.map(theme => theme[mode][`--${token}`])
            expect(native, token).toEqual(valuesOf(mode, token))
        }
    })
})
