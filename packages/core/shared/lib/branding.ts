/** The color of a document when the organization chose none. It is data, and no color of the theme. */
export const DEFAULT_BRAND_COLOR = '#0d9488'

const HEX_COLOR = /^#[0-9a-f]{6}$/i

export function isValidColor(value: string): boolean {
    return HEX_COLOR.test(value)
}
