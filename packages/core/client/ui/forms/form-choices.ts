import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'

interface FormChoice {
    id: string
    definition: FormDefinition
}

/** What the form hooks need of the forms of a host, as `useFormsOfHost` gives them. */
export interface FormChoices {
    forms: readonly FormChoice[]
    defaultForm: FormChoice | undefined
    isReady: boolean
}
