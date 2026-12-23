/** The sign between the whole part and the fraction in the region of the device, or of `locale`. */
export const decimalSign = (locale?: string): string =>
    // The digits can be of another script, but each one is one character. So the sign is the second character.
    new Intl.NumberFormat(locale).format(1.5).charAt(1)
