import {
    extendCatalogForDraft,
    FORM_SUBMITTED_TRIGGER,
    formTriggerFields,
} from '@tinycld/core/client/lib/automation/form-trigger'
import type { CatalogResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { expect, test } from 'vitest'

const definition = definitionSchema.parse({
    version: 1,
    pages: [{ key: 'main', title: 'Main' }],
    fields: [
        { key: 'name', page: 'main', label: 'Name', kind: 'text' },
        { key: 'age', page: 'main', label: 'Age', kind: 'number' },
        { key: 'ok', page: 'main', label: 'OK', kind: 'toggle' },
        { key: 'when', page: 'main', label: 'When', kind: 'date' },
        {
            key: 'role',
            page: 'main',
            label: 'Role',
            kind: 'select',
            options: [{ value: 'dev', label: 'Developer' }],
        },
        { key: 'cv', page: 'main', label: 'CV', kind: 'file' },
        { key: 'todo', page: 'main', label: 'To do', kind: 'checklist' },
    ],
})

const catalog: CatalogResponse = {
    triggers: [
        {
            ref: FORM_SUBMITTED_TRIGGER,
            pkg: 'core',
            label: 'A web form is sent',
            collection: 'core/form_submissions',
            fields: [{ key: 'created', label: 'Sent at', type: 'date' }],
        },
        {
            ref: 'core:manual',
            pkg: 'core',
            label: 'Run manually',
            synthetic: 'manual',
            fields: [],
        },
    ],
    actions: [],
}

test('each kind of answer that a rule can read is a field', () => {
    expect(formTriggerFields(definition)).toEqual([
        { key: 'fields.name', label: 'Name', type: 'text' },
        { key: 'fields.age', label: 'Age', type: 'number' },
        { key: 'fields.ok', label: 'OK', type: 'boolean' },
        { key: 'fields.when', label: 'When', type: 'date' },
        { key: 'fields.role', label: 'Role', type: 'select', options: ['dev'] },
        { key: 'fields.cv', label: 'CV (file names)', type: 'text' },
    ])
})

test('the answers come after the fields of the form trigger, and of no other trigger', () => {
    const draft = { trigger: FORM_SUBMITTED_TRIGGER, triggerConfig: { form: 'f1' } }
    const [form, manual] = extendCatalogForDraft(catalog, draft, definition).triggers
    expect(form?.fields.map(({ key }) => key).slice(0, 2)).toEqual(['created', 'fields.name'])
    expect(manual).toBe(catalog.triggers[1])
})

test('with no form or another trigger, the catalog is the same object', () => {
    const triggerConfig = {}
    const draft = { trigger: FORM_SUBMITTED_TRIGGER, triggerConfig }
    expect(extendCatalogForDraft(catalog, draft, undefined)).toBe(catalog)
    const manual = { trigger: 'core:manual', triggerConfig }
    expect(extendCatalogForDraft(catalog, manual, definition)).toBe(catalog)
})
