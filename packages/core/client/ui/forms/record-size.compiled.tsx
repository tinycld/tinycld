// For `record-size.test.ts`. The name of the file makes Vitest run the React Compiler on it, as the build of the app does
// on each file.
import { asFormHost } from '@tinycld/core/shared/internal/lib/forms/fixtures/tables'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import { FormRenderer } from './FormRenderer'
import { useAutoPatch } from './use-auto-patch'
import { useCreateFromChoices } from './use-form-create'
import { type PatchResult, useEditFromChoices } from './use-form-edit'

export const hostDef = hostDefSchema.parse({
    key: 'gizmos:gadget',
    label: 'Gadget',
    collection: 'gizmos/gadgets',
    formColumn: 'form',
    fieldsColumn: 'fields',
    columns: ['title'],
    builtin: [{ key: 'title', label: 'Title', kind: 'text', storage: 'column', required: true }],
})
const host = asFormHost(hostDef)
const CONTEXT = { today: '2026-01-10', userId: 'me' }

export interface Gadget extends Record<string, unknown> {
    id: string
    title: string
    form: string
    fields: Record<string, unknown>
}
export type Forms = { id: string; definition: FormDefinition }[]
export type Edit = ReturnType<typeof useEditFromChoices>
export type Create = ReturnType<typeof useCreateFromChoices>

interface EditPageProps {
    forms: Forms
    record: Gadget
    onRender: (edit: Edit) => void
}

const useGadget = (forms: Forms, record: Gadget) =>
    useEditFromChoices({ forms, defaultForm: forms[0], isReady: true }, host, record, CONTEXT)

function EditForm({ edit, record }: { edit: Edit; record: Gadget }) {
    if (!edit.definition) return null
    return (
        <FormRenderer
            host={host}
            ui={null}
            definition={edit.definition}
            layout="sections"
            form={edit.form}
            schemaRef={edit.schemaRef}
            context={CONTEXT}
            recordId={record.id}
            summary="root"
        />
    )
}

export function EditPage({ forms, record, onRender }: EditPageProps) {
    const edit = useGadget(forms, record)
    onRender(edit)
    return <EditForm edit={edit} record={record} />
}

type AutoEditPageProps = EditPageProps & {
    save: (split: Omit<PatchResult, 'written'>) => Promise<void>
}

export function AutoEditPage({ forms, record, onRender, save }: AutoEditPageProps) {
    const edit = useGadget(forms, record)
    useAutoPatch(edit, save, 0)
    onRender(edit)
    return <EditForm edit={edit} record={record} />
}

export function CreatePage({
    forms,
    onRender,
}: {
    forms: Forms
    onRender: (create: Create) => void
}) {
    const choices = { forms, defaultForm: forms[0], isReady: true }
    const create = useCreateFromChoices(choices, host, undefined, CONTEXT)
    onRender(create)
    if (!create.definition) return null
    return (
        <FormRenderer
            host={host}
            ui={null}
            definition={create.definition}
            layout="sections"
            form={create.form}
            schemaRef={create.schemaRef}
            context={CONTEXT}
        />
    )
}
