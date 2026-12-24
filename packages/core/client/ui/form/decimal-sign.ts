export interface NumberSigns {
    /** Between the whole part and the fraction. */
    decimal: string
    /** Between the groups of digits. */
    group: string
}

/** The signs of a number in the region of the device, or of `locale`. */
export function numberSigns(locale?: string): NumberSigns {
    // The digits can be of another script, so the region tells them too
    const digits = new Intl.NumberFormat(locale, { useGrouping: false }).format(1234567890)
    const sample = new Intl.NumberFormat(locale).format(1234567.5)
    const signs = Array.from(sample).filter(sign => !digits.includes(sign))
    return { group: signs[0] ?? ',', decimal: signs.at(-1) ?? '.' }
}
