// The action `core:notify`. It writes a notification in this server, and the delivery of core sends the push.

import {
    escapedForUrl,
    hasValue,
    refusedParam,
    SkippedAction,
} from '@tinycld/core/server/internal/automation/action-params'
import { findTrigger } from '@tinycld/core/server/internal/automation/entries'
import {
    type CoreSend,
    hasCurrentRecord,
    type PlannedStep,
} from '@tinycld/core/server/internal/automation/run-action'
import { fitTitle } from '@tinycld/core/server/internal/notify/request'
import { parseRefSafe } from '@tinycld/core/shared/internal/lib/automation/helpers'
import { pageLink } from '@tinycld/core/shared/internal/lib/automation/outgoing'
import { MAX_PATH, safePath } from '@tinycld/core/shared/internal/lib/notify/safe-path'

/** No error for a title with no text: another person can choose it, and an error counts as a failure of the rule. */
const titleOf = (filled: string) => fitTitle(filled.trim()).trim() || '(no title)'

// The delivery throws for these mistakes too, with a text for a developer
function pathOf(filled: string, isOfValue: boolean) {
    const path = filled.trim()
    if (path === '') return undefined
    if (path.length > MAX_PATH) {
        throw refusedParam(isOfValue, 'The link of this notification is too long.')
    }
    if (safePath(path) === null) {
        throw refusedParam(isOfValue, 'The link of this notification is not a page of the app.')
    }
    return path
}

/**
 * The subject, so that a package that takes the access away can withdraw the notification. None for a deleted record.
 *
 * The step can run after such a withdraw, and then nothing would take the notification away. So it is skipped when the
 * record is gone, or when the owner of a personal rule cannot read it now.
 */
async function subjectOf(step: PlannedStep) {
    const { trigger, record, rule } = step
    const found = findTrigger(trigger.ref)
    if (found === undefined || trigger.collection === null || record === null) return undefined
    if ('on' in found.trigger && found.trigger.on === 'delete') return undefined
    if (!(await hasCurrentRecord(step, found.entry))) {
        throw new SkippedAction(
            rule.scope === 'personal'
                ? 'The record of this notification is gone, or the author of this rule may not see it now.'
                : 'The record of this notification is gone.'
        )
    }
    return { collection: trigger.collection, id: record.id }
}

export const notifyOwner: CoreSend = {
    // The server continues the write, because the delivery takes no signal
    tooLate: 'The server took too long. The notification can still arrive.',
    checks: { url: pageLink },
    // A value is data of another person. It stays one part of the path, the query or the fragment
    escapes: { url: escapedForUrl },
    /**
     * Core shows the text to its reader with no check of the access. So the text has only the values of the plan, which
     * the owner of the rule could read at the event, and it goes to this owner only.
     */
    async run(step, { params }) {
        const { runId, index, owner, server } = step
        // First, so that a record that is gone never counts as a failure of the rule
        const record = await subjectOf(step)
        const body = params.body?.trim()
        const path = pathOf(params.url ?? '', hasValue(step.action.params.url, step.fields))
        const { pkg } = parseRefSafe(step.trigger.ref)
        const request = {
            type: 'automation',
            title: titleOf(params.title ?? ''),
            ...(body && { body }),
            ...(path !== undefined && { path }),
            ...(record !== undefined && { record }),
            // The delivery and the push ask the level again: either can come later than this step
            // No row names core
            ...(pkg !== 'core' && { dataPackage: pkg }),
        }
        // The key makes a step that runs again send nothing new
        await server.notify.notifyUsers([owner.id], request, {
            key: `automation:${runId}:${index}`,
        })
    },
}
