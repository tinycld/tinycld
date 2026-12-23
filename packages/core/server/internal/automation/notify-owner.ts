// The action `core:notify`. It writes a notification in this server, and the delivery of core sends the push.

import { escapedForUrl } from '@tinycld/core/server/internal/automation/action-params'
import { findTrigger } from '@tinycld/core/server/internal/automation/entries'
import type { CoreSend, PlannedStep } from '@tinycld/core/server/internal/automation/run-action'
import { fitTitle, MAX_PATH } from '@tinycld/core/server/internal/notify/request'
import { safePath } from '@tinycld/core/server/internal/notify/safe-path'
import { hasOpenEscape } from '@tinycld/core/shared/internal/lib/automation/outgoing'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/**
 * The link as the rule has it, with its placeholders. `safePath` needs `/a` with its end, or `/p/` with a character, so a
 * placeholder cannot come before the page is sure. The values of a run can still make it unsafe: `pathOf` asks again.
 */
const pageLink = z
    .string()
    .trim()
    .refine(link => link === '' || safePath(link) !== null, {
        abort: true,
        error: 'Enter a page of this app, such as /a/settings. A placeholder can only be after /a/ or /p/.',
    })
    .refine(link => !hasOpenEscape(link), { error: 'In a link, write the sign % as %25.' })

// The delivery throws for these mistakes too, with a text for a developer
function titleOf(filled: string) {
    const title = fitTitle(filled.trim())
    if (title.trim() === '') throw new Error('The title of this notification is empty.')
    return title
}

function pathOf(filled: string) {
    const path = filled.trim()
    if (path === '') return undefined
    if (path.length > MAX_PATH) throw new Error('The link of this notification is too long.')
    if (safePath(path) === null) {
        throw new Error('The link of this notification is not a page of the app.')
    }
    return path
}

/** The subject, so that a package that takes the access away can withdraw the notification. None for a deleted record. */
function subjectOf({ trigger: { ref, collection }, record }: PlannedStep) {
    const trigger = findTrigger(ref)?.trigger
    const isDelete = trigger !== undefined && 'on' in trigger && trigger.on === 'delete'
    if (collection === null || record === null || isDelete) return undefined
    return { collection, id: record.id }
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
        const body = params.body?.trim()
        const path = pathOf(params.url ?? '')
        const record = subjectOf(step)
        const request = {
            type: 'automation',
            title: titleOf(params.title ?? ''),
            ...(body && { body }),
            ...(path !== undefined && { path }),
            ...(record !== undefined && { record }),
        }
        // The key makes a step that runs again send nothing new
        await server.notify.notifyUsers([owner.id], request, {
            key: `automation:${runId}:${index}`,
        })
    },
}
