import { readCrop } from '@tinycld/core/shared/lib/avatar'
import { isValidColor } from '@tinycld/core/shared/lib/branding'

const NAME_MAX = 255
const CROP_MAX = 200

interface BrandingTexts {
    name: string | null
    logo_crop: string | null
    brand_color: string | null
}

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

/** The texts of a row of `core/org_branding` as the server stores them. It throws a `BrandingError`. */
export function normalizeBranding(
    row: Partial<Readonly<BrandingTexts & { logo: string | null }>>
): BrandingTexts {
    return {
        name: nameOf(row.name),
        // A crop with no logo would later move another logo
        logo_crop: row.logo ? cropOf(row.logo_crop) : null,
        brand_color: colorOf(row.brand_color),
    }
}

function nameOf(value: string | null | undefined): string | null {
    const name = value?.trim() || null
    // By code point: an emoji is one character for the user
    if (name !== null && [...name].length > NAME_MAX) {
        throw new BrandingError(
            'name_too_long',
            'name',
            `The name can have at most ${NAME_MAX} characters.`
        )
    }
    return name
}

function cropOf(value: string | null | undefined): string | null {
    if (!value) return null
    if (value.length > CROP_MAX) {
        const message = `The position of the logo can have at most ${CROP_MAX} characters.`
        throw new BrandingError('crop_too_long', 'logo_crop', message)
    }
    if (readCrop(value) === null) {
        const message = 'The position of the logo is not correct. Set it again.'
        throw new BrandingError('crop_invalid', 'logo_crop', message)
    }
    return value
}

function colorOf(value: string | null | undefined): string | null {
    const color = value?.trim().toLowerCase() || null
    if (color !== null && !isValidColor(color)) {
        const message = 'Enter # and six hex digits, like #0d9488'
        throw new BrandingError('color_invalid', 'brand_color', message)
    }
    return color
}
