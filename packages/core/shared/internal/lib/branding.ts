import { readCrop } from '@tinycld/core/shared/lib/avatar'
import { isValidColor } from '@tinycld/core/shared/lib/branding'

const NAME_MAX = 255
const CROP_MAX = 200

export interface BrandingTexts {
    name: string | null
    logo_crop: string | null
    brand_color: string | null
}

export type BrandingRow = Partial<Readonly<BrandingTexts & { logo: string | null }>>

/** A value that the server refuses. The message is for the user. */
export class BrandingError extends Error {
    override name = 'BrandingError'
    constructor(
        readonly code: 'name_too_long' | 'crop_too_long' | 'crop_invalid' | 'color_invalid',
        readonly field: keyof BrandingTexts,
        message: string
    ) {
        super(message)
    }
}

/**
 * The texts of a row of `core/org_branding` as the server stores them. It throws a `BrandingError`. A text that is the
 * same in `old` stays as it is, so that a wrong one that is stored already does not stop a change of another value.
 */
export function normalizeBranding(row: BrandingRow, old?: BrandingRow): BrandingTexts {
    const textOf = (field: keyof BrandingTexts, normalize: (text: string) => string | null) => {
        const text = row[field] ?? null
        return text === null || text === old?.[field] ? text : normalize(text)
    }
    return {
        name: textOf('name', nameOf),
        // A crop with no logo would later move another logo
        logo_crop: row.logo ? textOf('logo_crop', cropOf) : null,
        brand_color: textOf('brand_color', colorOf),
    }
}

/** The control characters that are no white space. */
const CONTROL = /[^\P{Cc}\s]/gu

function nameOf(text: string): string | null {
    // The name is in titles and on one line of a document
    const name = text.replace(CONTROL, '').replace(/\s+/g, ' ').trim()
    // By code point: an emoji is one character for the user
    if ([...name].length > NAME_MAX) {
        const message = `The name can have at most ${NAME_MAX} characters.`
        throw new BrandingError('name_too_long', 'name', message)
    }
    return name || null
}

function cropOf(text: string): string | null {
    if (text === '') return null
    const isTooLong = text.length > CROP_MAX
    if (isTooLong || readCrop(text) === null) {
        // The user does not see the text of the crop, so its length says nothing to them
        const message = 'The position of the logo is not correct. Set it again.'
        throw new BrandingError(isTooLong ? 'crop_too_long' : 'crop_invalid', 'logo_crop', message)
    }
    return text
}

function colorOf(text: string): string | null {
    const color = text.trim().toLowerCase()
    if (color === '') return null
    if (!isValidColor(color)) {
        const message = 'Enter # and six hex digits, like #0d9488.'
        throw new BrandingError('color_invalid', 'brand_color', message)
    }
    return color
}
