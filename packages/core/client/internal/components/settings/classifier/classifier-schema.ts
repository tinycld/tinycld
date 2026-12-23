import { z } from '@tinycld/core/client/ui/form'
import { CLASSIFIER_SETTINGS } from '@tinycld/core/shared/internal/lib/classifier-settings'

/** The text with a point for the decimals. The number keyboard of many languages has only a comma. */
export const withPoint = (text: string) => text.trim().replace(',', '.')

// A field is a text, as the input has it: an empty one would become 0 as a number, and stop each classification
const numberText = z
    .string()
    .overwrite(withPoint)
    .min(1, 'Enter a value')
    .refine(value => Number.isFinite(Number(value)), { error: 'Enter a number', abort: true })

const hasCents = (value: string) => Number(Number(value).toFixed(2)) === Number(value)

const shareText = ({ min, max }: { min: number; max: number }) =>
    numberText.refine(
        value => Number(value) >= min && Number(value) <= max,
        `Use a value from ${min} to ${max}`
    )

export const classifierSchema = z.object({
    budgetUsd: numberText
        .refine(value => Number(value) >= 0, 'The budget cannot be negative')
        // "1,234" can mean a thousand, and would be a budget of 1.234
        .refine(hasCents, 'Use at most two decimals, and no separator for thousands'),
    fullThreshold: shareText(CLASSIFIER_SETTINGS.fullThreshold),
    autoActionThreshold: shareText(CLASSIFIER_SETTINGS.autoActionThreshold),
})

export type ClassifierValues = z.infer<typeof classifierSchema>
