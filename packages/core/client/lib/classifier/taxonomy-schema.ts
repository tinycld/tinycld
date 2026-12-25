import { z } from '@tinycld/core/client/ui/form'
import {
    CLASSIFIER_ASSIGN_WHEN_MAX,
    CLASSIFIER_LABELS_MAX,
    CLASSIFIER_NAME_MAX,
} from '@tinycld/core/shared/internal/lib/classifier-limits'
import { isAtMost } from '@tinycld/core/shared/internal/lib/text-length'

export const MAX_TAXONOMY_LABELS = CLASSIFIER_LABELS_MAX
/** The server does not start a classification with fewer: the model would have no choice. */
export const MIN_TAXONOMY_LABELS = 2

const taxonomyRowSchema = z.object({
    /** The id of the row in `core/classifier_labels`. A new row has a new id, so a new name does not change the row. */
    id: z.string(),
    name: z
        .string()
        .trim()
        .min(1, 'Enter a name')
        .refine(
            isAtMost(CLASSIFIER_NAME_MAX),
            `A name has at most ${CLASSIFIER_NAME_MAX} characters`
        ),
    assignWhen: z
        .string()
        .trim()
        .min(1, 'Describe when to use this label')
        .refine(
            isAtMost(CLASSIFIER_ASSIGN_WHEN_MAX),
            `This text has at most ${CLASSIFIER_ASSIGN_WHEN_MAX} characters`
        ),
    autoAction: z.boolean(),
})

/** How two names are compared: a person reads "Junk" and "junk" as one label. */
export const sameNameKey = (name: string) => name.trim().toLowerCase()

export const taxonomySchema = z
    .object({
        rows: z
            .array(taxonomyRowSchema)
            .min(
                MIN_TAXONOMY_LABELS,
                `Add at least ${MIN_TAXONOMY_LABELS} labels: the model chooses one of them`
            )
            .max(MAX_TAXONOMY_LABELS, `Use at most ${MAX_TAXONOMY_LABELS} labels`),
    })
    .superRefine(({ rows }, context) => {
        const seen = new Set<string>()
        for (const [index, { name }] of rows.entries()) {
            const key = sameNameKey(name)
            if (seen.has(key)) {
                context.addIssue({
                    code: 'custom',
                    path: ['rows', index, 'name'],
                    message: 'Another label has this name',
                })
            }
            seen.add(key)
        }
    })

export type TaxonomyFormValues = z.infer<typeof taxonomySchema>
export type TaxonomyRowValues = TaxonomyFormValues['rows'][number]

/** A list of labels that a package offers as a start. */
export interface TaxonomyPreset {
    id: string
    label: string
    rows: readonly Omit<TaxonomyRowValues, 'id'>[]
}
