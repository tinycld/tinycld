// What a submission of a web form says, as texts. The answers are the ones that the visitor sent: the fields of the form
// can have another kind, other choices or be gone since then, and each answer must still show.
import type { FormDefinition, FormField } from '@tinycld/core/shared/lib/forms/definition'

export interface Answer {
    key: string
    label: string
    text: string
}

function optionLabel(field: FormField, value: unknown): string {
    if (field.kind !== 'select') return String(value)
    return field.options.find(option => option.value === value)?.label ?? String(value)
}

const textOf = (value: unknown) =>
    typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value)

function answerText(field: FormField | undefined, value: unknown): string {
    if (value === undefined || value === null || value === '') return ''
    if (typeof value === 'boolean') return value ? 'Yes' : 'No'
    if (field?.kind === 'table' && Array.isArray(value)) return `${value.length} rows`
    if (Array.isArray(value)) {
        return value.map(one => (field ? optionLabel(field, textOf(one)) : textOf(one))).join(', ')
    }
    if (typeof value === 'object') return JSON.stringify(value)
    return field ? optionLabel(field, value) : String(value)
}

function answersByKey(answers: unknown): Record<string, unknown> {
    if (!answers || typeof answers !== 'object') return {}
    return answers as Record<string, unknown>
}

/** A file field names its files here. They show in their own list, with a download. */
function namesOnlyFiles(value: unknown, fileIds: ReadonlySet<string>) {
    if (value === undefined) return true
    return [value].flat().every(one => typeof one === 'string' && fileIds.has(one))
}

/** The answers to the fields that the form has, in its order. */
export function answersOf(
    definition: FormDefinition,
    answers: unknown,
    fileIds: ReadonlySet<string>
): Answer[] {
    const byKey = answersByKey(answers)
    return definition.fields
        .filter(field => {
            // A field that asked for something else before can be a file field now
            if (field.kind === 'file') return !namesOnlyFiles(byKey[field.key], fileIds)
            return field.kind !== 'builtin' || byKey[field.key] !== undefined
        })
        .map(field => ({
            key: field.key,
            label: field.label,
            text: answerText(field, byKey[field.key]),
        }))
}

/** The answers to fields that the form no longer has. Only the key says what each one was. */
export function removedAnswersOf(definition: FormDefinition, answers: unknown): Answer[] {
    const known = new Set(definition.fields.map(field => field.key))
    return Object.entries(answersByKey(answers))
        .filter(([key]) => !known.has(key))
        .map(([key, value]) => ({ key, label: key, text: answerText(undefined, value) }))
}

/** The fields whose texts the list asks for. The server takes at most this many. */
const PREVIEW_KEYS = 20

export const previewKeysOf = (definition: FormDefinition): string[] =>
    definition.fields
        .filter(field => field.kind === 'text' || field.kind === 'textarea')
        .slice(0, PREVIEW_KEYS)
        .map(field => field.key)

/** The first two text answers, for the row of a submission in the list. */
export function previewOf(definition: FormDefinition, texts: Record<string, string>): string {
    return previewKeysOf(definition)
        .map(key => texts[key]?.trim() ?? '')
        .filter(text => text !== '')
        .slice(0, 2)
        .join(' · ')
}
