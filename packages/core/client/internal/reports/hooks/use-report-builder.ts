import { FerrobaseError, newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { useQueryClient } from '@tanstack/react-query'
import { useSetPageParams } from '@tinycld/core/client/internal/lib/page-params'
import { isGone, saved } from '@tinycld/core/client/internal/lib/refusals'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { useDebouncedValue } from '@tinycld/core/client/lib/use-debounced-value'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { useForm, useWatch, zodResolver } from '@tinycld/core/client/ui/form'
import schema from '@tinycld/core/schema'
import type { ParamDef, ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { CatalogSource } from '@tinycld/core/shared/internal/reports/types'
import { contentVersion } from '@tinycld/core/shared/internal/reports/version'
import { useEffect, useMemo, useState } from 'react'
import type { Catalog } from '../lib/builder/columns'
import {
    type BuilderDraft,
    builderSchema,
    draftFromSpec,
    emptyDraft,
    type FormulaDraft,
    keptParams,
    specFromDraft,
} from '../lib/builder/draft'
import { firstRefused, problemsFromError, type Refused } from '../lib/builder/errors'
import { reportHref, useReportBase } from '../lib/report-base'
import { forgetSavedRuns } from '../lib/run-client'
import { definitionText, readStoredDefinition, refuseTooLarge } from '../lib/stored-definition'
import { EDIT_KEY } from '../lib/view-url'
import { useBackToReports } from './use-back-to-reports'
import type { SavedReport } from './use-report-record'

const PREVIEW_DELAY_MS = 400
const GONE = 'This report was deleted, or you can no longer open it. Use Save as…'

/** The version on the server, from the refusal of a save that did not know it. Null for another error. */
const refusedVersion = (error: unknown) =>
    error instanceof FerrobaseError && error.reason === 'changed_elsewhere'
        ? Number(error.field)
        : null

export interface BuilderInput {
    mode: 'new' | 'edit'
    catalog: Catalog
    base: CatalogSource
    /** The report as it was when the builder opened. */
    record: SavedReport | null
    spec: ReportSpec | null
    /** The report as it is now; absent when the builder makes one, or the user cannot read it. */
    current?: SavedReport
}

/** What a report holds, of the parts that the builder writes. `spec` is as it is stored, for its version. */
interface Content {
    title: string
    description: string
    spec: unknown
}

/** The report that Save writes. */
interface Target {
    id: string
    /** As the builder last saw the record: another content is a change by another person. */
    known: Content
    /** What the user's draft began with: a part that the draft has not changed is not written. */
    began: { title: string; description: string; specText: string }
}

/** A refused submit: the builder opens the section and shows the error. `nonce` marks each refusal. */
export type Reveal = Refused & { nonce: number }

/** The change of another person that the question is about. */
interface Asked {
    /** The report as the builder sees it at the question. */
    content: Content
    /** The version on the server, which "Overwrite" replaces. */
    version: number
}

type SaveInput = {
    draft: BuilderDraft
    asCopy: boolean
    title: string
    typed: string
    /** After "Overwrite". */
    over?: Asked
}

function contentOf(record: SavedReport): Content {
    return {
        title: record.title ?? '',
        description: record.description ?? '',
        spec: record.spec,
    }
}

function changedParts(draft: BuilderDraft, spec: ReportSpec, began: Target['began']) {
    const changes: Partial<{ title: string; description: string; spec: ReportSpec }> = {}
    if (draft.title !== began.title) changes.title = draft.title
    if (draft.description !== began.description) changes.description = draft.description
    if (definitionText(spec) !== began.specText) changes.spec = spec
    return changes
}
const LIST_CHANGE = { shouldDirty: true } as const
const LIST_NAMES = [
    'params',
    'columns',
    'filter',
    'groups',
    'sort',
    'pivot',
    'layout',
    'detailLabel',
    'display',
] as const

// The draft as the preview runs it: the spec text of the last valid draft, so a
// draft that is invalid for a moment keeps the last valid preview in view. It is
// "information from a previous render", kept by setting state during render.
function useLastValidSpecText(specText: string): string {
    const [lastValid, setLastValid] = useState(specText)
    if (specText && specText !== lastValid) setLastValid(specText)
    return specText || lastValid
}

// The builder's form and its save. The preview runs the draft as it would be
// saved, 400 ms after the last valid change; a title is not needed to preview.
// Only a draft the schema accepts reaches specFromDraft, which reads it as valid.
export function useReportBuilder(input: BuilderInput) {
    const { mode, catalog, base, record, spec, current } = input
    const { user } = useAuth()
    // The route of the report view; `base` in this hook is the builder's source.
    const reportBase = useReportBase()
    const queryClient = useQueryClient()
    const reports = usePackage('core').collection(schema.reports)
    const setPageParams = useSetPageParams()
    const toReports = useBackToReports()
    const draftSchema = useMemo(() => builderSchema(catalog), [catalog])
    const defaults = useMemo(
        () =>
            record && spec
                ? draftFromSpec(
                      spec,
                      { title: record.title ?? '', description: record.description ?? '' },
                      catalog
                  )
                : emptyDraft(base),
        [record, spec, catalog, base]
    )
    const form = useForm<BuilderDraft>({
        resolver: zodResolver(draftSchema),
        mode: 'onChange',
        defaultValues: defaults,
        // A refused submit opens the section of the error before anything takes the focus
        shouldFocusError: false,
    })
    // The spec that the builder writes for a stored one, to say if the user changed it
    const specTextOf = (stored: ReportSpec) => {
        const draft = draftFromSpec(stored, { title: 'T', description: '' }, catalog)
        const read = draftSchema.safeParse(draft)
        return read.success ? definitionText(specFromDraft(read.data, catalog)) : ''
    }
    // The report that Save writes: the one that is open, or the one that a save made. Local to this builder.
    const [target, setTarget] = useState<Target | null>(() => {
        if (!record || !spec) return null
        const known = contentOf(record)
        const began = { title: known.title, description: known.description }
        return { id: record.id, known, began: { ...began, specText: specTextOf(spec) } }
    })
    const [reveal, setReveal] = useState<Reveal | null>(null)
    // The question about a change by another person: local UI state
    const [asked, setAsked] = useState<Asked | null>(null)
    // The move after a save goes after the render that turned the leave guard off, or the guard would hold it
    const [leave, setLeave] = useState<{ go: () => void } | null>(null)
    useEffect(() => leave?.go(), [leave])
    const values = useWatch({ control: form.control })
    // Read in each render, not where it is used: the compiler keeps a part of the result by what the part names, and a
    // read of `form.formState` inside the part is not one. The leave guard then never sees the change.
    const { isDirty } = form.formState
    const parsed = draftSchema.safeParse({ ...values, title: 'Preview' })
    const specText = parsed.success ? JSON.stringify(specFromDraft(parsed.data, catalog)) : ''
    const debounced = useDebouncedValue(useLastValidSpecText(specText), PREVIEW_DELAY_MS)
    const previewSpec = useMemo(
        () => (debounced ? readStoredDefinition(JSON.parse(debounced)) : null),
        [debounced]
    )
    // The Discard confirm of an edit: local UI state.
    const [isConfirmingDiscard, setConfirmingDiscard] = useState(false)

    // Every change that can drop the last reader of a param recomputes the params
    // in the same edit (R20), validated once by the list change that follows.
    const keep = (patch: Partial<BuilderDraft>, added: readonly ParamDef[] = []) =>
        form.setValue('params', keptParams({ ...form.getValues(), ...patch }, ...added), {
            shouldDirty: true,
        })
    // setValue's shouldValidate reaches only registered fields, and a condition tree
    // or a sort formula has none; one list's change can also make another refuse (a
    // removed column leaves a group or a condition without it). So every list is
    // validated again, and its refusals show before Save (title and description are
    // fields of their own, validated as they are typed).
    const validateLists = () => void form.trigger([...LIST_NAMES])

    const leaveEditMode = () => setPageParams({ [EDIT_KEY]: undefined })
    const exit = () => (mode === 'edit' ? leaveEditMode() : toReports())

    const open = (id: string) => {
        if (mode === 'edit' && id === record?.id) leaveEditMode()
        else openPage(reportHref(`${reportBase}/${id}`), { action: 'replace' })
    }

    const showError = handleMutationErrorsWithForm({
        setError: form.setError,
        getValues: form.getValues,
        operation: 'reports.save',
    })

    // A refusal keeps the draft: the form is reset only by a success
    const save = useMutation({
        mutationFn: async ({ draft, asCopy, title, over }: SaveInput) => {
            const nextSpec = specFromDraft(draft, catalog)
            refuseTooLarge(nextSpec)
            if (target && !asCopy) {
                const changes = changedParts(draft, nextSpec, target.began)
                const from = over?.content ?? target.known
                const version = over?.version ?? contentVersion(from)
                if (Object.keys(changes).length > 0) {
                    // A row that left the store has no update
                    if (!current) throw new UserError(GONE)
                    await saved(
                        reports.update(target.id, row => {
                            Object.assign(row, changes)
                            // The server refuses when the report has another version (`version.ts`)
                            row.updated = -version
                        }),
                        () => false
                    ).catch(error => {
                        throw isGone(error) ? new UserError(GONE) : error
                    })
                }
                return { id: target.id, title, spec: nextSpec, known: { ...from, ...changes } }
            }
            const id = newId()
            const known = { title, description: draft.description, spec: nextSpec }
            // The server sets `source`, `updated` and `broken`
            await saved(
                reports.insert({ id, owner: user.id, ...known, published: false }),
                () => false
            )
            return { id, title, spec: nextSpec, known }
        },
        onSuccess: ({ id, title, spec: written, known }, { draft, typed }) => {
            // The view comes back on the same run key; its cached run is the old spec's.
            forgetSavedRuns(queryClient, id)
            const values = form.getValues()
            const sent = { ...draft, title }
            if (JSON.stringify(values) === typed) {
                form.reset(sent)
                setLeave({ go: () => open(id) })
                return
            }
            // What the user typed while the save ran stays in the builder. The draft began with what was sent, not
            // with the record: a part of another person that the draft never had is not written over by the next Save.
            const began = {
                title,
                description: draft.description,
                specText: definitionText(written),
            }
            setTarget({ id, known, began })
            form.reset(sent)
            const next = values.title === draft.title ? { ...values, title } : values
            form.reset(next, { keepDefaultValues: true })
        },
        onError: (error, { asCopy }) => {
            // The row here can be late, so the refusal carries the version that the question is about
            const version = refusedVersion(error)
            if (target && version !== null) {
                setAsked({ content: current ? contentOf(current) : target.known, version })
                return
            }
            const problems = problemsFromError(error)
            for (const problem of problems) {
                // The title of a copy is not the one in the form: its prompt shows the refusal
                const isOfField =
                    problem.path === 'description' || (problem.path === 'title' && !asCopy)
                if (isOfField) {
                    form.setError(problem.path as 'title' | 'description', {
                        type: 'server',
                        message: problem.message,
                    })
                }
            }
            // Spec problems show in their sections (saveProblems); anything else is a message.
            if (problems.length === 0) showError(error)
        },
    })

    const send = (draft: BuilderDraft, asCopy: boolean, title: string, over?: Asked) =>
        save.mutate({ draft, asCopy, title, over, typed: JSON.stringify(form.getValues()) })
    const submit = (onValid: (draft: BuilderDraft) => void) =>
        void form.handleSubmit(onValid, errors => {
            const refused = firstRefused(errors)
            if (refused) setReveal(last => ({ ...refused, nonce: (last?.nonce ?? 0) + 1 }))
        })()
    /** The content of the report now, when another person changed it since the builder last saw it. */
    const changedElsewhere = () => {
        if (!target || current?.id !== target.id) return null
        const now = contentOf(current)
        return contentVersion(now) === contentVersion(target.known) ? null : now
    }
    const problems = save.error ? problemsFromError(save.error) : []
    const isCopyRefused = save.variables?.asCopy === true

    return {
        mode,
        form,
        catalog,
        base,
        previewSpec,
        title: values.title ?? '',
        isDirty,
        isSaving: save.isPending,
        isSaved: leave !== null,
        saveProblems: problems.filter(problem => !(isCopyRefused && problem.path === 'title')),
        /** The refusal of the title of a copy. */
        copyError: isCopyRefused
            ? (problems.find(problem => problem.path === 'title')?.message ?? null)
            : null,
        /** Drops the refusal of the last save. */
        onDismissRefusal: save.reset,
        reveal,
        onSave: () => {
            submit(draft => {
                const changed = changedElsewhere()
                if (changed) setAsked({ content: changed, version: contentVersion(changed) })
                else send(draft, false, draft.title)
            })
        },
        onSaveAs: (title: string) => submit(draft => send(draft, true, title)),
        isAskingChanged: asked !== null,
        onKeepChanged: () => setAsked(null),
        onOverwrite: () => {
            setAsked(null)
            submit(draft => send(draft, false, draft.title, asked ?? undefined))
        },
        // An edit closes by a param change, which no leave guard sees, so it asks here.
        // A new report closes by leaving its route, where the panel's leave guard asks.
        onClose: () => {
            if (mode === 'edit' && isDirty) setConfirmingDiscard(true)
            else exit()
        },
        isConfirmingDiscard,
        onKeepEditing: () => setConfirmingDiscard(false),
        /** A registered control's edit (a total, a sort order) can change what another refuses. */
        validateLists,
        onDiscard: () => {
            setConfirmingDiscard(false)
            form.reset(defaults)
            exit()
        },
        // Each replaces a whole list as one change, so a move or a removal is one edit.
        // `added` are the params a change newly asks for.
        setColumns: (items: BuilderDraft['columns']) => {
            keep({ columns: items })
            form.setValue('columns', items, LIST_CHANGE)
            validateLists()
        },
        setGroups: (items: BuilderDraft['groups'], ...added: ParamDef[]) => {
            keep({ groups: items }, added)
            form.setValue('groups', items, LIST_CHANGE)
            validateLists()
        },
        setSort: (items: BuilderDraft['sort'], ...added: ParamDef[]) => {
            keep({ sort: items }, added)
            form.setValue('sort', items, LIST_CHANGE)
            validateLists()
        },
        setLayout: (items: BuilderDraft['layout']) => {
            keep({ layout: items })
            form.setValue('layout', items, LIST_CHANGE)
            validateLists()
        },
        setFilter: (filter: BuilderDraft['filter'], ...added: ParamDef[]) => {
            keep({ filter }, added)
            form.setValue('filter', filter, LIST_CHANGE)
            validateLists()
        },
        setDetailLabel: (label: FormulaDraft | null) => {
            keep({ detailLabel: label })
            form.setValue('detailLabel', label, LIST_CHANGE)
            validateLists()
        },
        setDisplay: (display: BuilderDraft['display']) => {
            form.setValue('display', display, LIST_CHANGE)
            validateLists()
        },
        setParams: (params: BuilderDraft['params']) => {
            form.setValue('params', params, LIST_CHANGE)
            validateLists()
        },
        setPivotPath: (path: BuilderDraft['pivot']['path']) => {
            form.setValue('pivot.path', path, LIST_CHANGE)
            validateLists()
        },
    }
}

export type ReportBuilder = ReturnType<typeof useReportBuilder>
