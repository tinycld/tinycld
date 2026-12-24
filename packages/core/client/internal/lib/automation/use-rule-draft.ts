import { newId } from '@ferrobase/client'
import type { DraftConditions } from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import { isSameDraft, type RuleDraft } from '@tinycld/core/client/internal/lib/automation/draft'
import { ruleDraftSchemaFor } from '@tinycld/core/client/internal/lib/automation/rule-draft-schema'
import { useForm, useWatch, zodResolver } from '@tinycld/core/client/ui/form'
import type {
    CatalogResponse,
    RuleActionItem,
} from '@tinycld/core/shared/internal/lib/automation/api'
import type { TriggerConfig } from '@tinycld/core/shared/lib/automation/types'
import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { createFormControl, type FieldErrors, useFormState } from 'react-hook-form'

const WATCHED = ['name', 'scope', 'trigger', 'triggerConfig', 'conditions', 'actions'] as const
/** What a test against the records reads. */
const TESTED = ['triggerConfig', 'conditions'] as const

/** The values and the errors of a draft. It is no hook: the page has it, and the content of the dialog shows it. */
export const makeDraftControl = (initial: RuleDraft) =>
    createFormControl<RuleDraft>({ defaultValues: initial }).formControl

export type DraftControl = ReturnType<typeof makeDraftControl>

const NEVER = () => () => {}

/** Whether the draft is another one than `initial`. It renders only when the answer changes. */
export function useIsDraftDirty(
    start: { formControl: DraftControl; initial: RuleDraft } | undefined
): boolean {
    const subscribe = useMemo(() => {
        if (start === undefined) return NEVER
        return (callback: () => void) =>
            start.formControl.subscribe({ formState: { values: true }, callback })
    }, [start])
    const read = () =>
        start !== undefined && !isSameDraft(start.formControl.getValues(), start.initial)
    return useSyncExternalStore(subscribe, read, () => false)
}

/**
 * The values of the builder. It is apart from `useRuleDraft`, because the catalog for the checks can depend on them: a web
 * form brings its answers.
 */
export function useDraftValues(formControl: DraftControl) {
    const { control } = formControl
    const [name, scope, trigger, triggerConfig, conditions, actions] = useWatch({
        control,
        name: WATCHED,
    })
    const stopProcessing = useWatch({ control, name: 'stopProcessing' })
    const draft: RuleDraft = {
        name,
        scope,
        trigger,
        triggerConfig,
        conditions,
        actions,
        stopProcessing,
    }
    return { formControl, draft }
}

/**
 * The errors of the draft, in a new object after each change. The library writes an error that comes after the submit,
 * such as a refusal of the server, into the object that it gave before. Compiled code sees no change in it.
 */
function useDraftErrors({ control, subscribe }: DraftControl) {
    // Not the `formState` of the form: its object changes and the form does not, so compiled code can keep an old one
    const { errors, isSubmitted } = useFormState({ control })
    const [latest, setLatest] = useState<FieldErrors<RuleDraft>>()
    useLayoutEffect(
        () =>
            subscribe({
                formState: { errors: true },
                callback: state => setLatest({ ...state.errors }),
            }),
        [subscribe]
    )
    return { errors: latest ?? errors, isSubmitted }
}

/**
 * The form of the builder. The cards change the draft with the functions below, because most changes are of its form:
 * another trigger takes away the conditions and the actions that were made for the one before it. The errors show after
 * the first save, and follow each change from then on.
 *
 * `stored` is the rule as the builder opened it.
 */
export function useRuleDraft(
    { formControl, draft }: ReturnType<typeof useDraftValues>,
    catalog: CatalogResponse,
    stored?: RuleDraft
) {
    const { control, getValues, setValue, handleSubmit, trigger: validate } = formControl
    const resolver = useMemo(
        () => zodResolver(ruleDraftSchemaFor(catalog, stored)),
        [catalog, stored]
    )
    useForm({ formControl, resolver })
    const { errors, isSubmitted } = useDraftErrors(formControl)

    const check = () => {
        // Of the whole draft: one change can make another part right or wrong
        if (isSubmitted) void validate()
        // The errors that a test showed
        else if (Object.keys(errors).length > 0) void validate(TESTED)
    }

    /** Before a test: whether the server can take the parts that it reads. Shows what is wrong with them. */
    const checkForTest = () => validate(TESTED)

    function selectTrigger(ref: string): void {
        // The menu shows the choice, so a press on it is a way to close the menu and must not clear the rule
        if (ref === getValues('trigger')) return
        setValue('trigger', ref)
        setValue('triggerConfig', {})
        setValue('conditions', { match: 'all', groups: [] })
        setValue('actions', [])
        check()
    }

    function setTriggerConfig(config: TriggerConfig): void {
        setValue('triggerConfig', config)
        check()
    }

    function setConditions(conditions: DraftConditions): void {
        setValue('conditions', conditions)
        check()
    }

    function setActions(actions: RuleActionItem[]): void {
        setValue('actions', actions)
        check()
    }

    function addAction(ref: string): string {
        const uid = newId()
        setActions([...getValues('actions'), { uid, ref, params: {} }])
        return uid
    }

    const removeAction = (uid: string) =>
        setActions(getValues('actions').filter(action => action.uid !== uid))

    const setParam = (uid: string, key: string, value: RuleActionItem['params'][string]) =>
        setActions(
            getValues('actions').map(action =>
                action.uid === uid
                    ? { ...action, params: { ...action.params, [key]: value } }
                    : action
            )
        )

    return {
        control,
        draft,
        errors,
        isSubmitted,
        handleSubmit,
        selectTrigger,
        setTriggerConfig,
        setConditions,
        setActions,
        addAction,
        removeAction,
        setParam,
        /** For an input with a name of its own, whose change can make another part right or wrong. */
        check,
        checkForTest,
    }
}

export type RuleForm = ReturnType<typeof useRuleDraft>
