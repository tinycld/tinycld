import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import {
    CHANGED_MEANWHILE,
    NOT_SAVED_MEANWHILE,
} from '@tinycld/core/client/internal/lib/forms/live-notes'
import { withoutFilled } from '@tinycld/core/client/internal/lib/forms/missing-values'
import { type FieldIssue, wrongKeysOf } from '@tinycld/core/client/internal/lib/forms/wrong-keys'
import { markFormGone } from '@tinycld/core/client/internal/lib/gone-forms'
import { isRecord } from '@tinycld/core/client/lib/errors'
import { useFormsOfHost } from '@tinycld/core/client/lib/forms/use-forms-of-host'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { useForm } from '@tinycld/core/client/ui/form'
import type { Positions } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { recordSizeProblem } from '@tinycld/core/shared/internal/lib/forms/record-size'
import { settleRecord } from '@tinycld/core/shared/internal/lib/forms/rule-hidden'
import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import { rowsOf } from '@tinycld/core/shared/internal/lib/forms/sent-changes'
import type { FormDefinition, FormField } from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'
import { type EvalContext, evaluate, type FormValues } from '@tinycld/core/shared/lib/forms/logic'
import {
    computedCellsOf,
    planTableWrites,
    type StoredRows,
    type TableWritePlan,
} from '@tinycld/core/shared/lib/forms/table-rows'
import {
    buildSchema,
    type ChecklistItem,
    completeTables,
    computedKeysOf,
    type HostSchemas,
    isHostTable,
    mergeValues,
    prepareValues,
    type SplitValues,
    splitValues,
    tableColumnsOf,
} from '@tinycld/core/shared/lib/forms/values'
import { useRef } from 'react'
import type { ZodTypeAny } from 'zod'
import { withoutComputedColumns } from './client-columns'
import { EMPTY_DEFINITION, EMPTY_STATE } from './empty-schema'
import type { FormChoices } from './form-choices'
import { formErrorHandler, lostKeyOf } from './form-error-handler'
import { showHiddenErrors } from './hidden-errors'
import { sayTablesNotSaved, unsavedTablesOf } from './hidden-tables'
import { copyValues, useLiveDraft } from './use-live-draft'
import { isLostValueGone, type LostSource, useLostField } from './use-lost-field'
import { useSchemaRefResolver } from './use-schema-ref-resolver'
import { hiddenKeysOf, useSizeError } from './use-size-error'
import { useTableErrors } from './use-table-errors'
import { pathOfSize, withRecordSizeLimit } from './with-record-size-limit'

/**
 * Edit mode: values come from the record; each `patch()` returns the keys
 * that changed, split for the host's update mutation. When a custom key
 * changed, `fields` is the record's whole JSON column with the changes laid
 * over it, so the host can write it as is without dropping other keys.
 * `columns` has only the columns to write, and never a computed built-in one:
 * the server writes those. The host writes the record and the rows of its
 * tables in one `atomic` call.
 *
 * The record is a live row. When another client edits it, the hook merges the
 * change into the form: a list whose rows have ids merges by the id of the row
 * and by cell, and any other value is one value. What the user changed stays;
 * where both changed the same thing, the field shows a message with the other
 * value, and a save writes the value of the user.
 *
 * `patch()` validates only the changed keys and returns null when one is
 * invalid. A form that saves itself leaves out the wrong keys and saves the
 * others. It does not mark anything saved: the host writes the result, then
 * calls `markSaved(result.written)` in the mutation's `onSuccess`, and gives
 * `onError` to the mutation, whose variables are the result. A host that catches
 * the error itself calls `markFailed(result.written, error)`. After `unknown_outcome` the
 * server can have the save, so the next `patch()` asks it first. When another person
 * changed the same thing since, that `patch()` gives null: the field shows the other
 * value, and the user saves again. Each save must get one of
 * the two: until then its changes count as edits of the user, and its new rows as
 * rows that the server has, for five minutes at most. After a failed write everything is
 * still an edit, and the next patch sends it again. `written` holds only the
 * changed keys and the values that were sent, so an edit made while the write
 * was in flight stays an edit. Give back that same object: it names the save.
 *
 * For a host table, `tables` holds the rows the host loaded, `patch()` returns
 * the rows in `tables` (computed cells filled) and the write plan in
 * `tableWrites`. An update has only the cells that the user changed, so write it
 * with `updatedFieldsOf`: the whole row would set back what another person wrote.
 * A checklist with `storage: 'rows'` has its write plan there too.
 */
export type PatchResult = SplitValues & {
    written: FormValues
    /** For each host table and each checklist with `storage: 'rows'` in this patch: the rows to insert, update and remove, against the rows that the server has. */
    tableWrites: Record<string, TableWritePlan>
}

const rowsIn = <T extends { id: string }>(stored: Record<string, StoredRows<T>>) =>
    Object.fromEntries(Object.entries(stored).map(([key, { rows }]) => [key, rows]))

/** The values without the tables whose rows are not loaded: they say nothing about the rows. */
function loadedValues(host: FormHostDef, def: FormDefinition | undefined, values: FormValues) {
    const out = { ...values }
    for (const f of def?.fields ?? [])
        if (isHostTable(host, f) && out[f.key] === undefined) delete out[f.key]
    return out
}

function computedCellsIn(host: FormHostDef, def: FormDefinition | undefined, key: string) {
    const field = def?.fields.find(f => f.key === key)
    return computedCellsOf(field && tableColumnsOf(host, field))
}

function tableWritesOf(
    def: FormDefinition,
    host: FormHostDef,
    before: FormValues,
    { rows, tables }: SplitValues,
    /** Each position that a row can have in the store. */
    storedIn: (field: string) => ReadonlyMap<string, readonly number[]>
): Record<string, TableWritePlan> {
    const out: Record<string, TableWritePlan> = {}
    for (const f of def.fields) {
        const after = tables[f.key] ?? (f.key in rows ? rowsOf(rows[f.key]) : undefined)
        if (!after) continue
        const columns = tableColumnsOf(host, f) ?? []
        const rowsBefore = rowsOf(before[f.key]) ?? []
        out[f.key] = planTableWrites(rowsBefore, after, columns, storedIn(f.key))
    }
    return out
}

/** The positions that the plans write. */
function positionsIn(plans: Record<string, TableWritePlan>): Positions {
    const ofPlan = ({ insert, update }: TableWritePlan) => {
        const out = new Map(insert.map(({ row, position }) => [row.id, position] as const))
        for (const { id, position } of update) if (position !== undefined) out.set(id, position)
        return out
    }
    return Object.fromEntries(Object.entries(plans).map(([key, plan]) => [key, ofPlan(plan)]))
}

/** Who starts a save: the user, with a button, or a form that saves itself after each change. */
type SavedBy = 'user' | 'form'

/** The labels of the fields that a save leaves out. With none, `problem` says why nothing is saved. */
export type OnWrong = (labels: string[], problem?: string) => void

const goneSetError = () => {}
markFormGone(goneSetError)

/** The error of a save of a record that the form left is a message, and never on a field of the next record. */
const NO_FORM = { setError: goneSetError, getValues: () => ({}) }

/** The `written` of a `PatchResult`, which TanStack Query gives to `onError` as the variables of the mutation. */
function writtenOf(result: unknown): FormValues | undefined {
    if (!isRecord(result) || !isRecord(result.written)) return undefined
    return result.written
}

export function useFormEdit(
    host: FormHost,
    record: Record<string, unknown> & { id: string },
    context: EvalContext,
    /**
     * The items of each checklist with `storage: 'rows'`, with their stored positions, from the
     * host's own live query (`storedRowsOf`).
     */
    checklists: Record<string, StoredRows<ChecklistItem>> = {},
    /**
     * The rows of each host table, with their stored positions, from the host's own live query
     * (`storedRowsOf`). Pass a table only once its rows have loaded: while it is absent the table
     * shows "Loading rows…" and totals over it keep their stored values.
     */
    tables: Record<string, StoredRows> = {},
    /** The host UI's component schemas (`FormHostUi.schemas`), used by every validation here. */
    schemas: HostSchemas = {},
    /** The host UI's whole-record schema (`FormHostUi.recordSchema`), run after the field schemas. */
    recordSchema?: ZodTypeAny
) {
    const choices = useFormsOfHost(host.key)
    return useEditFromChoices(
        choices,
        host,
        record,
        context,
        checklists,
        tables,
        schemas,
        recordSchema
    )
}

/** `useFormEdit` with the forms of the host from the caller, so that a test needs no server. */
export function useEditFromChoices(
    { forms, defaultForm, isReady }: FormChoices,
    host: FormHost,
    record: Record<string, unknown> & { id: string },
    context: EvalContext,
    checklists: Record<string, StoredRows<ChecklistItem>> = {},
    tables: Record<string, StoredRows> = {},
    schemas: HostSchemas = {},
    recordSchema?: ZodTypeAny
) {
    const named = (record[host.formColumn] as string) || ''
    const found = forms.find(f => f.id === named)
    const chosen = found ?? defaultForm
    const definition: FormDefinition | undefined = chosen?.definition
    // The form the record names is deleted or unreadable: the record edits on the
    // default, and the host can log the id it lost. Not while the forms still load.
    const fallback = named && isReady && !found ? named : undefined
    const values = definition
        ? mergeValues(host, definition, record, rowsIn(checklists), rowsIn(tables))
        : {}
    const initialSchema = definition
        ? buildSchema(
              definition,
              host,
              evaluate(definition, values, context),
              schemas,
              recordSchema,
              undefined,
              values
          )
        : buildSchema(EMPTY_DEFINITION, host, EMPTY_STATE, schemas)
    // The schema of a host must not find null for a value that the record lacks
    const { schemaRef, resolver } = useSchemaRefResolver(initialSchema, held =>
        withoutFilled(held, values)
    )
    // Not the `values` prop: react-hook-form merges a list of it by index, so an edit would go into another row
    const form = useForm<FormValues>({
        resolver,
        defaultValues: copyValues(values),
        mode: 'onBlur',
    })
    useTableErrors(form, definition, host)
    const complete = (given: FormValues) =>
        definition ? completeTables(definition, host, given) : given
    // With the user: the changes of one must never show for the next one
    const recordKey = JSON.stringify([context.userId, host.key, record.id])
    const live = useLiveDraft({
        form,
        recordKey,
        values: loadedValues(host, definition, values),
        isReady: definition !== undefined,
        computedOf: key => computedCellsIn(host, definition, key),
        complete,
    })
    const lostSource: LostSource = { definition, stored: record[host.fieldsColumn] }
    const { lostField, keepLostMessage, sayLostChanges } = useLostField(
        form,
        lostSource,
        'update record',
        live.isChanged
    )
    const showError = formErrorHandler(host, form, 'update record', lostField)
    const showErrorOfLeft = formErrorHandler(host, NO_FORM, 'update record', lostField)

    /** What a save of `typed` writes. */
    const writeOf = (def: FormDefinition, typed: FormValues) => {
        const draft = completeTables(def, host, typed)
        const known = live.expected()(draft)
        const { state, sentOf } = settleRecord({ def, host, ctx: context }, draft, known)
        const sent = sentOf(draft)
        // For a field that is not sent, a total and the schema of the record read the value that the server has. The live
        // value can lack an answered save
        const recordOf = (given: FormValues) => ({ ...known, ...sentOf(given) })
        const current = prepareValues(def, host, { ...known, ...sent })
        const computedKeys = computedKeysOf(def, host)
        // Compared here and not read from react-hook-form, which knows nothing of a save on its way. A field that is
        // not sent stays dirty: when the rule shows it again, the user gets its error
        const isToSend = (key: string) =>
            key in sent && !computedKeys.includes(key) && !sameValue(draft[key], known[key])
        const dirtyKeys = def.fields.map(f => f.key).filter(isToSend)
        const changed: FormValues = {}
        for (const key of dirtyKeys) changed[key] = current[key]
        // A total moves when the rows under it do; it is never dirty itself. One that
        // reads rows not passed in kept its stored value, so it is not written.
        for (const key of computedKeys)
            if (!sameValue(current[key], known[key])) changed[key] = current[key]
        const split = withoutComputedColumns(host, splitValues(host, def, changed))
        // The JSON column is written whole, so a saved key that the live record lacks must be in it
        const late = Object.fromEntries(
            Object.entries(known).filter(([key, value]) => !sameValue(value, values[key]))
        )
        const column = (record[host.fieldsColumn] ?? {}) as Record<string, unknown>
        const stored = { ...column, ...splitValues(host, def, late).fields }
        const isWritingFields = Object.keys(split.fields).length > 0
        const fields = isWritingFields ? { ...stored, ...split.fields } : {}
        const hidden = hiddenKeysOf(def, state)
        // The whole column, as the server counts it
        const sizeProblem = isWritingFields
            ? recordSizeProblem({ definition: def, fields, stored, hidden })
            : null
        return {
            known,
            state,
            recordOf,
            dirtyKeys,
            unsent: Object.keys(draft).filter(
                key => !(key in sent) || !def.fields.some(f => f.key === key)
            ),
            split: { ...split, fields },
            unsaved: unsavedTablesOf(def, host, draft, sent),
            sizeProblem,
        }
    }
    const noteSize = useSizeError(form, () =>
        definition ? writeOf(definition, copyValues(live.typed())).sizeProblem : null
    )

    /** Checks the keys to send. A record that the form left has no inputs for an error. */
    const isValid = async (typed: FormValues, keys: string[]) => {
        if (live.hasLeft()) {
            const { error } = await schemaRef.current.safeParseAsync(typed)
            return !error?.issues.some(({ path }) => keys.includes(String(path[0])))
        }
        const ok = await form.trigger(keys)
        // The form went to another record during the check, so the error is not of what it shows now
        if (!ok && live.hasLeft()) form.clearErrors(keys)
        return ok
    }

    // What the last save left out of the hidden tables, so that a form that saves itself tells the user one time
    const saidRef = useRef<FormValues>({})
    const sayUnsaved = (tables: FormField[], typed: FormValues, by: SavedBy) => {
        const before = saidRef.current
        const nameOf = ({ key }: FormField) => `${recordKey}.${key}`
        saidRef.current = Object.fromEntries(tables.map(f => [nameOf(f), typed[f.key]]))
        const isNew = (f: FormField) => by === 'user' || !sameValue(before[nameOf(f)], typed[f.key])
        sayTablesNotSaved(tables.filter(isNew), 'update record')
    }

    /** False when the look at the server after a lost save stops this one. */
    const canGoOn = async (reading: Promise<boolean>, by: SavedBy) => {
        const tell = (error: unknown) => {
            if (live.hasLeft()) showErrorOfLeft(error)
            // With no button, the note is enough, and `useAutoPatch` tries again with the next change
            else if (by === 'user') showError(error)
        }
        try {
            if (!(await reading)) return true
            tell(new UserError(live.hasLeft() ? NOT_SAVED_MEANWHILE : CHANGED_MEANWHILE))
        } catch (error) {
            tell(error)
            // `useAutoPatch` logs it
            if (by === 'form') throw error
        }
        return false
    }

    /** The errors of the record as `values` would save it. */
    const issuesOf = async (def: FormDefinition, values: FormValues): Promise<FieldIssue[]> => {
        const { known, state, recordOf, sizeProblem } = writeOf(def, values)
        const schema = withRecordSizeLimit(
            buildSchema(def, host, state, schemas, recordSchema, recordOf, known),
            sizeProblem
        )
        const { error } = await schema.safeParseAsync(values)
        return (error?.issues ?? []).map(({ path, message }) => ({
            key: String(path[0] ?? ''),
            id: JSON.stringify([path, message]),
            message,
        }))
    }

    /** The errors that `typed` has and the record does not. A check of the changed keys alone misses those of a rule. */
    const addedIssues = async (def: FormDefinition, typed: FormValues, known: FormValues) => {
        const before = new Set((await issuesOf(def, known)).map(issue => issue.id))
        return (await issuesOf(def, typed)).filter(issue => !before.has(issue.id))
    }
    // The fields that did not change and that show an error of a change of another field
    const flaggedRef = useRef<string[]>([])
    /** `checked` are the keys that the save checks itself. Their errors are not to take away here. */
    const showOthers = async (checked: string[], issues: FieldIssue[]) => {
        const others = issues
            .map(issue => issue.key)
            .filter(key => key !== '' && !checked.includes(key))
        const keys = [...new Set([...flaggedRef.current, ...others])]
        flaggedRef.current = others
        // Also the ones of the last time: nothing else would take their error away
        if (keys.length > 0 && !live.hasLeft()) await form.trigger(keys)
    }

    const plan = async (by: SavedBy, onWrong?: OnWrong): Promise<PatchResult | null> => {
        if (!definition) return null
        const reading = live.readLost()
        if (reading && !(await canGoOn(reading, by))) return null
        // Taken before the check, which waits: the user can type during it
        const typed = copyValues(live.typed())
        const first = writeOf(definition, typed)
        // No save would ever end the lost change of a field that a rule hides, or that left the form
        const whole = live.endLost(new Set(first.unsent)) ? writeOf(definition, typed) : first
        const { known, state, recordOf, dirtyKeys, sizeProblem } = whole
        const schema = buildSchema(definition, host, state, schemas, recordSchema, recordOf, known)
        schemaRef.current = withRecordSizeLimit(schema, sizeProblem)
        // Only the dirty keys are validated: a field an admin tightened later must not
        // block an unrelated edit. With `root`, a new save takes away the refusal of the one before.
        const sizePath = sizeProblem ? [pathOfSize(sizeProblem)] : []
        const isOk = await isValid(typed, [...new Set([...dirtyKeys, 'root', ...sizePath])])
        // The problem is of the values of this save, and the check of one field comes later
        schemaRef.current = schema
        if (!live.hasLeft()) {
            noteSize(sizeProblem)
            showHiddenErrors(
                form,
                definition.fields.filter(f => !state.fields[f.key]?.visible),
                isOk ? [] : dirtyKeys
            )
        }
        // Also when another field stops the save: the check took the message above the form away
        const keys = definition.fields.map(f => f.key)
        sayLostChanges(live.newLostFields(typed, keys))
        let toWrite = whole
        const added = by === 'form' ? await addedIssues(definition, typed, known) : []
        // Not the path of the size: a check of it with no limit would take its message away
        if (by === 'form') await showOthers([...dirtyKeys, 'root', ...sizePath], added)
        if (!isOk || added.length > 0) {
            // A form that saves itself has no button: without this, one wrong field would keep all others unsaved
            if (by === 'user') return null
            const wrong = await wrongKeysOf(dirtyKeys, typed, known, values =>
                issuesOf(definition, values)
            )
            if (wrong.size === 0) {
                const issues = await issuesOf(definition, typed)
                const ofRecord = issues.find(({ key }) => key === '' || key === 'root')
                onWrong?.([], (ofRecord ?? issues[0])?.message)
                return null
            }
            const stored = Object.fromEntries([...wrong].map(key => [key, known[key]]))
            toWrite = writeOf(definition, { ...typed, ...stored })
            onWrong?.(definition.fields.filter(f => wrong.has(f.key)).map(f => f.label ?? f.key))
        }
        const { split, unsaved } = toWrite
        sayUnsaved(unsaved, typed, by)
        const written: FormValues = Object.fromEntries(
            toWrite.dirtyKeys.map(key => [key, typed[key]])
        )
        const tableWrites = tableWritesOf(definition, host, toWrite.known, split, key =>
            live.possiblePositions(key, (tables[key] ?? checklists[key])?.positions ?? {})
        )
        if (toWrite.dirtyKeys.length > 0)
            live.noteSent(known, {
                written,
                values: complete(written),
                positions: positionsIn(tableWrites),
            })
        return { ...split, written, tableWrites }
    }

    return {
        form,
        schemaRef,
        definition,
        fallback,
        /** For `useAutoPatch`, when no change is left and so no save runs: takes the error of a rule away that is over. */
        recheck: () => {
            if (flaggedRef.current.length > 0) form.trigger(flaggedRef.current)
        },
        /** The record of `patch`. */
        recordId: record.id,
        /** For `useAutoPatch`: the name of the record in the order of its saves, and the draft that they save. */
        recordKey,
        recordDraft: live.draft,
        /**
         * A second call at the same time waits for the first and plans after it. `useAutoPatch` gives `'form'`: the
         * result then has the correct changes only, and `onWrong` gets the labels of the fields that it leaves out.
         */
        patch: (by: SavedBy = 'user', onWrong?: OnWrong) => live.inTurn(() => plan(by, onWrong)),
        markSaved: (written: FormValues) => {
            const isOfLeft = live.isOfLeftRecord(written)
            live.noteSaved(written)
            // The server took a save, so what it refused before is over. A field with no input has no other moment
            if (isOfLeft) return
            for (const { key } of definition?.fields ?? [])
                if (form.getFieldState(key).error?.type === 'server') form.clearErrors(key)
        },
        markFailed: live.noteFailed,
        /** For `useAutoPatch`: a save from `now` does not send what the server refused with `error` in a save from here. */
        lostSource,
        isLostFieldGone: (error: unknown, now: { lostSource: LostSource }) =>
            isLostValueGone(lostKeyOf(host, error), lostSource, now.lostSource),
        keepLostMessage,
        onError: (error: unknown, result?: unknown) => {
            const written = writtenOf(result)
            live.noteFailed(written, error)
            if (written && live.isOfLeftRecord(written)) showErrorOfLeft(error)
            else showError(error)
        },
        /** True while `patch()` asks the server what became of a save with no answer. It counts as a save. */
        isReading: live.isReading,
        isReady,
    }
}
