import { newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { useQueryClient } from '@tanstack/react-query'
import { useSetPageParams } from '@tinycld/core/client/internal/lib/page-params'
import { saved } from '@tinycld/core/client/internal/lib/refusals'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { useOrgHref } from '@tinycld/core/client/lib/org-routes'
import { useDebouncedValue } from '@tinycld/core/client/lib/use-debounced-value'
import { useForm, useWatch, zodResolver } from '@tinycld/core/client/ui/form'
import schema from '@tinycld/core/schema'
import type { ParamDef, ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { CatalogSource } from '@tinycld/core/shared/internal/reports/types'
import { useMemo, useState } from 'react'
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
import { problemsFromError } from '../lib/builder/errors'
import { useReportBase } from '../lib/report-base'
import { forgetSavedRuns } from '../lib/run-client'
import { readStoredDefinition, refuseTooLarge } from '../lib/stored-definition'
import { EDIT_KEY } from '../lib/view-url'
import { useBackToReports } from './useBackToReports'
import type { SavedReport } from './useReportRecord'

const PREVIEW_DELAY_MS = 400

export interface BuilderInput {
    mode: 'new' | 'edit'
    catalog: Catalog
    base: CatalogSource
    record: SavedReport | null
    spec: ReportSpec | null
}

type SaveInput = { draft: BuilderDraft; asCopy: boolean; title: string }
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
    const { mode, catalog, base, record, spec } = input
    const { user } = useAuth()
    const orgHref = useOrgHref()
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
    })
    const values = useWatch({ control: form.control })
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

    // A refusal keeps the draft: the form is reset only by a success
    const save = useMutation({
        mutationFn: async ({ draft, asCopy, title }: SaveInput) => {
            const nextSpec = specFromDraft(draft, catalog)
            refuseTooLarge(nextSpec)
            if (mode === 'edit' && record && !asCopy) {
                await saved(
                    reports.update(record.id, row => {
                        row.title = draft.title
                        row.description = draft.description
                        row.spec = nextSpec
                    }),
                    () => false
                )
                return record.id
            }
            const id = newId()
            // The server sets `source`, `updated` and `broken`
            await saved(
                reports.insert({
                    id,
                    owner: user.id,
                    title,
                    description: draft.description,
                    spec: nextSpec,
                    published: false,
                }),
                () => false
            )
            return id
        },
        onSuccess: (id, { asCopy }) => {
            form.reset(form.getValues())
            if (mode === 'edit' && !asCopy) {
                // The view comes back on the same run key; its cached run is the old spec's.
                forgetSavedRuns(queryClient, id)
                leaveEditMode()
                return
            }
            openPage(orgHref(`${reportBase}/[id]`, { id }), { action: 'replace' })
        },
        onError: error => {
            const problems = problemsFromError(error)
            for (const problem of problems) {
                if (problem.path === 'title' || problem.path === 'description') {
                    form.setError(problem.path, { type: 'server', message: problem.message })
                }
            }
            // Spec problems show in their sections (saveProblems); anything else is a message.
            if (problems.length === 0) {
                handleMutationErrorsWithForm({
                    setError: form.setError,
                    getValues: form.getValues,
                    operation: 'reports.save',
                })(error)
            }
        },
    })

    return {
        mode,
        form,
        catalog,
        base,
        previewSpec,
        title: values.title ?? '',
        isDirty: form.formState.isDirty,
        isSaving: save.isPending,
        isSaved: save.isSuccess,
        saveProblems: save.error ? problemsFromError(save.error) : [],
        onSave: () => {
            void form.handleSubmit(draft =>
                save.mutate({ draft, asCopy: false, title: draft.title })
            )()
        },
        onSaveAs: (title: string) => {
            void form.handleSubmit(draft => save.mutate({ draft, asCopy: true, title }))()
        },
        // An edit closes by a param change, which no leave guard sees, so it asks here.
        // A new report closes by leaving its route, where the panel's leave guard asks.
        onClose: () => {
            if (mode === 'edit' && form.formState.isDirty) setConfirmingDiscard(true)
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
