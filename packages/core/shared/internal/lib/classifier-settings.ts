/** A number that an owner or an admin saves in `core/settings`, with the `app` `core`. */
export interface NumberSetting {
    name: string
    /** What the server uses for no value and for a wrong one. */
    fallback: number
    min: number
    max: number
}

/** For the server and for the form. */
export const CLASSIFIER_SETTINGS = {
    budgetUsd: {
        name: 'classifier.monthly_budget_usd',
        fallback: 5,
        min: 0,
        max: Number.MAX_VALUE,
    },
    /** Below this confidence, the text of the record is sent too. */
    fullThreshold: {
        name: 'classifier.full_evidence_threshold',
        fallback: 0.7,
        min: 0,
        max: 1,
    },
    /** From this confidence, a package acts by itself. Below 0.5, the choice of the model says too little. */
    autoActionThreshold: {
        name: 'classifier.auto_action_threshold',
        fallback: 0.9,
        min: 0.5,
        max: 1,
    },
} satisfies Record<string, NumberSetting>
