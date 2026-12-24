import type {
    CatalogField,
    CatalogResponse,
} from '@tinycld/core/shared/internal/lib/automation/api'
import type { TriggerConfig } from '@tinycld/core/shared/lib/automation/types'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'

export const FORM_SUBMITTED_TRIGGER = 'core:form-submitted'

const TYPE_BY_KIND: Partial<Record<string, CatalogField['type']>> = {
    text: 'text',
    textarea: 'text',
    number: 'number',
    computed: 'number',
    toggle: 'boolean',
    date: 'date',
    select: 'select',
    file: 'text',
}

/** The answers of a web form that a rule can read, as the trigger of the server gives them. */
export function formTriggerFields(definition: FormDefinition): CatalogField[] {
    return definition.fields.flatMap(field => {
        const type = TYPE_BY_KIND[field.kind]
        if (type === undefined) return []
        const label = field.kind === 'file' ? `${field.label} (file names)` : field.label
        const options = field.kind === 'select' && { options: field.options.map(o => o.value) }
        return [{ key: `fields.${field.key}`, label, type, ...options }]
    })
}

/**
 * The catalog with the answers of the chosen form in the fields of its trigger. The conditions, the placeholders and the
 * checks of the builder then offer them as each other field.
 */
export function extendCatalogForDraft(
    catalog: CatalogResponse,
    draft: { trigger: string; triggerConfig: TriggerConfig },
    definition: FormDefinition | undefined
): CatalogResponse {
    if (draft.trigger !== FORM_SUBMITTED_TRIGGER || !definition) return catalog
    const answers = formTriggerFields(definition)
    return {
        ...catalog,
        triggers: catalog.triggers.map(trigger =>
            trigger.ref === FORM_SUBMITTED_TRIGGER
                ? { ...trigger, fields: [...trigger.fields, ...answers] }
                : trigger
        ),
    }
}
