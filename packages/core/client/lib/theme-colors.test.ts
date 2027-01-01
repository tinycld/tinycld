import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
    TOAST_ACTION_COLOR,
    TOAST_ICON_COLORS,
} from '@tinycld/core/client/internal/components/toast-colors'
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
// `muted` is no surface: it is a middle gray in both modes, and no text of core can be read on it
const TEXT_ON: [text: string, surfaces: string[]][] = [
    ['foreground', SURFACES],
    ['muted-foreground', SURFACES],
    // The color of `link`, which each color theme changes
    ['accent-foreground', SURFACES],
    ['field-placeholder', ['field-background', 'background', 'surface', 'card', 'popover']],
    ['rail-text', ['rail-background']],
]
const TEXTS = ['light', 'dark'].flatMap(mode =>
    TEXT_ON.flatMap(([text, surfaces]) => surfaces.map(surface => ({ mode, text, surface })))
)

const toLinear = (part: number) =>
    part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
const fromLinear = (part: number) =>
    part <= 0.0031308 ? part * 12.92 : 1.055 * part ** (1 / 2.4) - 0.055

type Matrix = [number, number, number][]
const times = (matrix: Matrix, [x, y, z]: number[]) =>
    matrix.map(([a, b, c]) => a * x + b * y + c * z)

// The matrices of https://bottosson.github.io/posts/oklab
const RGB_TO_LMS: Matrix = [
    [0.4122214708, 0.5363325363, 0.0514459929],
    [0.2119034982, 0.6806995451, 0.1073969566],
    [0.0883024619, 0.2817188376, 0.6299787005],
]
const LMS_TO_RGB: Matrix = [
    [4.0767416621, -3.3077115913, 0.2309699292],
    [-1.2684380046, 2.6097574011, -0.3413193965],
    [-0.0041960863, -0.7034186147, 1.707614701],
]

const channels = (value: string) => value.split(' ').map(Number)
const blend = (one: number[], other: number[], share: number) =>
    one.map((part, index) => part * share + other[index] * (1 - share))

/** `color-mix(in oklab)`. The step from the cube roots to Lab is linear, so the mix is the same without it. */
function mixOnWeb(one: string, other: string, share: number): string {
    const roots = (value: string) =>
        times(
            RGB_TO_LMS,
            channels(value).map(part => toLinear(part / 255))
        ).map(Math.cbrt)
    const lms = blend(roots(one), roots(other), share).map(part => part ** 3)
    return times(LMS_TO_RGB, lms)
        .map(part => Math.round(Math.min(1, Math.max(0, fromLinear(part))) * 255))
        .join(' ')
}

/** On native, uniwind mixes the RGB values and does not read the `in oklab`. */
const mixOnNative = (one: string, other: string, share: number) =>
    blend(channels(one), channels(other), share).map(Math.round).join(' ')

/** The values of a `--color-*` in one mode, in each theme. A mix has one for the web and one for native. */
function drawnValuesOf(mode: string, name: string): string[] {
    const [, value = ''] = css.match(new RegExp(`--color-${name}: ([^;]+);`)) ?? []
    const [, plain] = value.match(/^rgb\(var\(--([a-z-]+)\)\)$/) ?? []
    if (plain) return valuesOf(mode, plain)
    const mix =
        /^color-mix\(in oklab, rgb\(var\(--([a-z-]+)\)\) (\d+)%, (?:rgb\(var\(--([a-z-]+)\)\)|black)\)$/
    const [, one, percent, other] = value.match(mix) ?? []
    if (!one) throw new Error(`cannot read --color-${name}: ${value}`)
    return valuesOf(mode, one).flatMap(first =>
        (other ? valuesOf(mode, other) : ['0 0 0']).flatMap(second =>
            [mixOnWeb, mixOnNative].map(mixed => mixed(first, second, Number(percent) / 100))
        )
    )
}

const TOAST_PARTS = ['light', 'dark'].flatMap(mode => [
    { mode, name: 'the action of a message', color: TOAST_ACTION_COLOR, least: 4.5 },
    ...Object.entries(TOAST_ICON_COLORS).map(([variant, color]) => ({
        mode,
        name: `the icon of ${variant}`,
        color,
        least: 3,
    })),
])

/** The files of the client of core, without its tests, that have the pattern. */
function filesWith(pattern: RegExp): string[] {
    const client = join(import.meta.dirname, '..')
    return readdirSync(client, { recursive: true, encoding: 'utf8' })
        .filter(file => /(?<!\.test)\.tsx?$/.test(file))
        .filter(file => pattern.test(readFileSync(join(client, file), 'utf8')))
        .sort()
}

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

    // WCAG AA: 3 for an icon, 4.5 for text of a normal size
    it.each(TOAST_PARTS)('gives $name a contrast of $least on its card in $mode mode', part => {
        const [card] = valuesOf(part.mode, 'surface-secondary')
        for (const color of drawnValuesOf(part.mode, part.color)) {
            expect(contrast(color, card), `${color} on ${card}`).toBeGreaterThanOrEqual(part.least)
        }
    })

    // WCAG AA for a control: the track of a switch that is off, beside its surface and beside its thumb
    it.each([
        'light',
        'dark',
    ])('shows a switch that is off with a contrast of 3 in %s mode', mode => {
        const track = readFileSync(join(import.meta.dirname, '../ui/switch/index.tsx'), 'utf8')
        const [, color = ''] = track.match(/ bg-([a-z-]+) data-\[checked=true\]:bg-/) ?? []
        for (const off of drawnValuesOf(mode, color)) {
            for (const surface of SURFACES.flatMap(name => valuesOf(mode, name))) {
                expect(contrast(off, surface), `${off} on ${surface}`).toBeGreaterThanOrEqual(3)
            }
        }
    })

    it('makes a link from the text color of the accent, and not from the fill', () => {
        const link = '--color-link: rgb(var(--accent-foreground));'
        expect(css.split(link)).toHaveLength(3)
    })

    // WCAG AA: the text of a button that the primary color fills
    it.each(
        ['light', 'dark'].flatMap(mode =>
            COLOR_THEMES.map(({ slug }, theme) => ({ mode, slug, theme }))
        )
    )('gives primary-foreground a contrast of 4.5 on $slug in $mode mode', part => {
        const [text, fill] = ['primary-foreground', 'primary'].map(
            token => valuesOf(part.mode, token)[part.theme]
        )
        expect(contrast(text, fill), `${text} on ${fill}`).toBeGreaterThanOrEqual(4.5)
    })

    // WCAG AA: the text and the icon on each fill of an action of a swiped row
    it.each([
        'light',
        'dark',
    ])('shows each swipe action with a contrast of 4.5 in %s mode', mode => {
        const row = readFileSync(
            join(import.meta.dirname, '../components/SwipeableRow.tsx'),
            'utf8'
        )
        const tones = [
            ...row.matchAll(/fill: 'bg-([a-z-]+)', text: 'text-([a-z-]+)', icon: '([a-z-]+)' \},/g),
        ]
        expect(tones).toHaveLength(5)
        for (const [, fill, text, icon] of tones) {
            expect(icon, fill).toBe(text)
            const fills = valuesOf(mode, fill)
            const texts = valuesOf(mode, text)
            // A color theme can change both tokens, or neither
            for (let theme = 0; theme < Math.max(fills.length, texts.length); theme++) {
                const [under, over] = [fills[theme] ?? fills[0], texts[theme] ?? texts[0]]
                expect(contrast(over, under), `${over} on ${under}`).toBeGreaterThanOrEqual(4.5)
            }
        }
    })

    // The same text stays on the button under a pointer and while it is pressed
    it.each(
        ['light', 'dark'].flatMap(mode => ['hover', 'active'].map(state => ({ mode, state })))
    )('keeps a primary button at a contrast of 4.5 on $state in $mode mode', part => {
        const button = readFileSync(join(import.meta.dirname, '../ui/button/index.tsx'), 'utf8')
        const state = new RegExp(
            `default:\\s*'bg-primary .*?data-\\[${part.state}=true\\]:bg-([^ ']+)`
        )
        const [color = '', percent] = (button.match(state)?.[1] ?? '').split('/')
        const fills = drawnValuesOf(part.mode, color)
        // A mix gives more than one value for each theme
        const perTheme = fills.length / COLOR_THEMES.length
        for (const [index, fill] of fills.entries()) {
            const theme = Math.floor(index / perTheme)
            const text = valuesOf(part.mode, 'primary-foreground')[theme]
            // A share of the color lets the surface below through
            const drawn = percent
                ? ['background', 'surface', 'card'].map(surface =>
                      blend(
                          channels(fill),
                          channels(valuesOf(part.mode, surface)[0]),
                          Number(percent) / 100
                      )
                          .map(Math.round)
                          .join(' ')
                  )
                : [fill]
            for (const under of drawn) {
                expect(contrast(text, under), `${text} on ${under}`).toBeGreaterThanOrEqual(4.5)
            }
        }
    })

    // --primary is a fill. On a dark surface a text in it is below 4.5, so a text takes `text-link`
    it('gives no text of core the primary color', () => {
        expect(filesWith(/\btext-primary(?!-foreground)/)).toEqual([])
    })

    // A text on it has a contrast of 3.8. The track of a switch holds no text
    it('fills only the track of a switch with muted', () => {
        expect(filesWith(/\bbg-muted(?!-)/)).toEqual(['ui/switch/index.tsx'])
    })

    // WCAG AA for a graphic: the part of an upload that is done, beside the rest of its bar
    it.each(['light', 'dark'])('shows the progress of an upload in %s mode', mode => {
        const bar = readFileSync(
            join(import.meta.dirname, '../ui/forms/fields/file-parts.tsx'),
            'utf8'
        )
        const [, color = ''] = bar.match(/h-1\.5 rounded-full bg-([a-z-]+) /) ?? []
        const [rest] = drawnValuesOf(mode, color)
        for (const done of valuesOf(mode, 'primary')) {
            expect(contrast(done, rest), `${done} on ${rest}`).toBeGreaterThanOrEqual(3)
        }
    })

    // Native takes the themes from color-themes.ts, and the web from global.css
    it.each(['light', 'dark'] as const)('has the same color themes for native in %s mode', mode => {
        for (const token of [
            'primary',
            'primary-foreground',
            'ring',
            'accent',
            'accent-foreground',
        ]) {
            const native = COLOR_THEMES.map(theme => theme[mode][`--${token}`])
            expect(native, token).toEqual(valuesOf(mode, token))
        }
    })
})
