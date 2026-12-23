export function hexToRgba(hex: string, alpha: number): string {
    const { r, g, b } = hexToRgb(hex)
    return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

interface Rgb {
    r: number
    g: number
    b: number
}

/**
 * Parse a `#rgb` or `#rrggbb` hex string into 0–255 channels. Falls back to
 * black for malformed input so callers never produce `NaN` colors.
 */
export function hexToRgb(hex: string): Rgb {
    let h = hex.replace('#', '').trim()
    if (h.length === 3) {
        h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
    }
    if (h.length !== 6 || /[^0-9a-fA-F]/.test(h)) {
        return { r: 0, g: 0, b: 0 }
    }
    return {
        r: Number.parseInt(h.slice(0, 2), 16),
        g: Number.parseInt(h.slice(2, 4), 16),
        b: Number.parseInt(h.slice(4, 6), 16),
    }
}

/**
 * Relative luminance (WCAG 2.x) of a color, 0 (black) – 1 (white).
 */
export function relativeLuminance(hex: string): number {
    const { r, g, b } = hexToRgb(hex)
    const toLinear = (c: number) => {
        const s = c / 255
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }
    return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}
