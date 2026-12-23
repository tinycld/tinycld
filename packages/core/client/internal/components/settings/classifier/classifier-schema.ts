import { z } from '@tinycld/core/client/ui/form'
import { CLASSIFIER_SETTINGS } from '@tinycld/core/shared/internal/lib/classifier-settings'

// A field is a text, as the input has it: an empty one would become 0 as a number, and stop each classification
const numberText = z
    .string()
    .trim()
    .min(1, 'Enter a value')
    .refine(value => Number.isFinite(Number(value)), 'Enter a number')

const shareText = ({ min, max }: { min: number; max: number }) =>
    numberText.refine(
        value => Number(value) >= min && Number(value) <= max,
        `Use a value from ${min} to ${max}`
    )

export const classifierSchema = z.object({
    budgetUsd: numberText.refine(value => Number(value) >= 0, 'The budget cannot be negative'),
    fullThreshold: shareText(CLASSIFIER_SETTINGS.fullThreshold),
    autoActionThreshold: shareText(CLASSIFIER_SETTINGS.autoActionThreshold),
})

export type ClassifierValues = z.infer<typeof classifierSchema>
