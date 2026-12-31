import { z } from '@tinycld/core/client/ui/form'
import type { NumberSigns } from '@tinycld/core/client/ui/form/decimal-sign'
import { parseNumberText, plainNumber } from '@tinycld/core/client/ui/form/number-input-text'
import { CLASSIFIER_SETTINGS } from '@tinycld/core/shared/internal/lib/classifier-settings'

const DECIMAL = { allowDecimal: true }

/** The text in the form that `Number` reads. One that is no clear number stays as it is, and the schema refuses it. */
export const plainText = (raw: string, signs: NumberSigns) =>
    parseNumberText(raw, DECIMAL, signs).text

// It looks at the text, not at the number: "1.000" can mean a thousand, and as a number it is 1 with no decimals
const CENTS_TEXT = /^-?\d*\.?\d{0,2}$/

/** The rules of the numbers, with the `signs` of the region of the device. */
export function classifierSchemaFor(signs: NumberSigns) {
    // A field is a text, as the input has it: an empty one would become 0 as a number, and stop each classification
    const numberText = z
        .string()
        .overwrite(text => plainText(text, signs))
        .min(1, { error: 'Enter a value', abort: true })
        .refine(text => plainNumber(text, DECIMAL) !== null, {
            error: 'Enter a number',
            abort: true,
        })
    // As the row gives it back: with "12.50", the form would show "12.5" as a change of another person
    const asStored = (text: string) => String(Number(text))
    const shareText = ({ min, max }: { min: number; max: number }) =>
        numberText
            .refine(
                text => Number(text) >= min && Number(text) <= max,
                `Use a value from ${min} to ${max}`
            )
            .overwrite(asStored)
    return z.object({
        budgetUsd: numberText
            .refine(text => Number(text) >= 0, 'The budget cannot be negative')
            .refine(text => CENTS_TEXT.test(text), 'Use at most two decimals')
            .overwrite(asStored),
        fullThreshold: shareText(CLASSIFIER_SETTINGS.fullThreshold),
        autoActionThreshold: shareText(CLASSIFIER_SETTINGS.autoActionThreshold),
    })
}

export type ClassifierValues = z.infer<ReturnType<typeof classifierSchemaFor>>
