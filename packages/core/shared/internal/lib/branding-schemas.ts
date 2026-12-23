import {
    BrandingError,
    type BrandingTexts,
    normalizeBranding,
} from '@tinycld/core/shared/internal/lib/branding'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { DEFAULT_BRAND_COLOR, isValidColor } from '@tinycld/core/shared/lib/branding'

/** A typed text as the server stores it. The rule and its message are those of the server, so the two cannot differ. */
const storedText = (field: keyof BrandingTexts) =>
    z.string().transform((typed, context) => {
        try {
            return normalizeBranding({ [field]: typed })[field] ?? ''
        } catch (error) {
            if (!(error instanceof BrandingError)) throw error
            context.addIssue({ code: 'custom', message: error.message })
            return z.NEVER
        }
    })

/** The server also takes an empty name, which means that nobody chose one. A person cannot go back to that. */
export const orgNameSchema = z.object({
    name: storedText('name').pipe(z.string().min(1, 'Enter a name')),
})

/** An empty color means the default. */
export const brandColorSchema = z.object({ brand_color: storedText('brand_color') })

/** The color of the preview for a typed text. */
export function swatchColor(typed: string): string {
    const color = typed.trim()
    return isValidColor(color) ? color : DEFAULT_BRAND_COLOR
}
