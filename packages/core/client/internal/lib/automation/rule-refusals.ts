// Where the builder shows a refusal of the server, and with which text.

import { FerrobaseError } from '@ferrobase/client'
import type { RuleDraft } from '@tinycld/core/client/internal/lib/automation/draft'
import { isFormGone } from '@tinycld/core/client/internal/lib/gone-forms'
import { explained } from '@tinycld/core/client/internal/lib/refusals'
import { errorToString, handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import type { Path, UseFormSetError } from 'react-hook-form'

export const SAVE_REFUSALS = {
    rule_denied: 'You cannot change this rule.',
    not_found: 'This rule does not exist any more.',
    conflict: 'The rule was not saved. Try again.',
    // Of a save, a switch and a new order: the checks of the server took too long, such as for very many rules
    hook_timeout:
        'The server took too long and changed nothing. Try again. If it fails again, move a rule fewer places at a time, or give the rule fewer conditions and actions.',
}

/** A dry run ends with this code when the server stops it, which has a text for a developer. */
export const DRY_RUN_REFUSALS = {
    timeout: 'This test takes too long. Use fewer conditions.',
    // The shared text speaks of a change, and a dry run makes none
    unknown_outcome: 'The server did not answer. Try again.',
    // For example records that are too large to read together. The text of the server is for a developer
    server_error: 'The test could not run. You can save the rule without a test.',
}

/** The form whose proof of work the builder may turn on: the one that was refused, while the rule still names it. */
export const formToOfferProof = (refused: string | null, chosen: string | undefined) =>
    refused !== null && refused === chosen ? refused : null

const PLACES: Readonly<Record<string, Path<RuleDraft>>> = {
    name: 'name',
    trigger_ref: 'trigger',
    'trigger_config.cron': 'triggerConfig.cron',
    'trigger_config.form': 'triggerConfig.form',
    // The limits: a list of groups is no place on the screen
    'conditions.groups': 'conditions',
}
const OF_CONDITION = /^conditions\.groups\.(\d+)\.conditions\.(\d+)\.(field|op|value)$/
const OF_ACTION = /^actions\.(\d+)\.(ref$|params\.(.+)$)/

/**
 * The place in the draft of a field that the server names, or null. The user can move and remove rows during the save, so
 * a row is found by its id: `sent` is the draft of the save, and `now` the one on the screen.
 */
export function placeInDraft(
    field: string,
    sent: RuleDraft,
    now: RuleDraft
): Path<RuleDraft> | null {
    const condition = OF_CONDITION.exec(field)
    if (condition) {
        const [, group, index, part] = condition
        const uid = sent.conditions.groups[Number(group)]?.conditions[Number(index)]?.uid
        const groups = now.conditions.groups.map(({ conditions }) =>
            conditions.findIndex(item => item.uid === uid)
        )
        const place = groups.findIndex(found => found !== -1)
        if (place === -1) return null
        return `conditions.groups.${place}.conditions.${groups[place]}.${part}` as Path<RuleDraft>
    }
    const action = OF_ACTION.exec(field)
    if (action) {
        const [, index, , param] = action
        const uid = sent.actions[Number(index)]?.uid
        const place = now.actions.findIndex(item => item.uid === uid)
        if (place === -1) return null
        // Not on `ref`: React Hook Form keeps an element under this key of an error
        return param === undefined ? `actions.${place}` : `actions.${place}.params.${param}`
    }
    return PLACES[field] ?? null
}

interface DraftForm {
    setError: UseFormSetError<RuleDraft>
    getValues: () => RuleDraft
}

/** The `onError` of a save: a refusal with a field goes to that field, and each other one to the top of the form. */
export function ruleSaveErrors({ setError, getValues }: DraftForm) {
    return (error: Error, sent: RuleDraft): void => {
        const known = explained(error, SAVE_REFUSALS)
        const field = known instanceof FerrobaseError ? known.field : undefined
        const place = field === undefined ? null : placeInDraft(field, sent, getValues())
        if (place !== null && !isFormGone(setError)) {
            setError(place, { type: 'server', message: errorToString(known) })
            return
        }
        handleMutationErrorsWithForm<RuleDraft>({
            setError,
            getValues,
            operation: 'automation.save',
            rootMessage: true,
        })(known)
    }
}
