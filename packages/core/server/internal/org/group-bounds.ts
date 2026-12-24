import { hooks, reject } from 'ferrobase:server'
import { GROUP_DESCRIPTION_MAX } from '@tinycld/core/shared/internal/lib/group-limits'

// Each user but a guest loads the groups, and the audit log copies them. Ferrobase bounds the name, but not the
// description.

/** A text that is the same as the `old` one stays, so that a long one that is stored already does not stop a new name. */
function checkDescription(text: string | null | undefined, old?: string | null): void {
    if (!text || text === old || text.length <= GROUP_DESCRIPTION_MAX) return
    const message = `A description has at most ${GROUP_DESCRIPTION_MAX} characters.`
    throw reject('too_long', message, { field: 'description' })
}

hooks.before('user_groups', 'create', ({ record }) => checkDescription(record.description))
hooks.before('user_groups', 'update', ({ record, old }) =>
    checkDescription(record.description, old.description)
)
