import type { AutomationDefinitions } from '@tinycld/core/shared/lib/automation/types'

export const CORE_PKG_SLUG = 'core'

/** The triggers and actions of core itself. */
export const CORE_AUTOMATION: AutomationDefinitions = {
    triggers: [
        { id: 'schedule', label: 'On a schedule', synthetic: 'schedule' },
        { id: 'manual', label: 'Run manually', synthetic: 'manual' },
        {
            // For the start of a new user: a welcome mail, a task on a board, a contact. It is in core, because no
            // feature owns the event.
            // `username`, `email` and `role` have a read rule. They are named here on purpose: a rule about a new
            // user needs them.
            // No `ownerField`: nobody owns a new user, so only a rule of the organization matches.
            id: 'user-added',
            label: 'A user joins',
            collection: 'users',
            on: 'create',
            fields: ['name', 'username', 'email', { key: 'role', label: 'Role' }],
        },
        {
            // One mention of a user in a comment of any package. The fields say where it is, and hold no text of it: the
            // person can lose the access to the record later.
            id: 'mentioned-in-comment',
            label: "I'm mentioned in a comment",
            collection: 'core/comment_mentions',
            on: 'create',
            ownerField: 'mentioned_user',
            fields: [
                { key: 'target_collection', label: 'Comment type' },
                { key: 'target_id', label: 'Record' },
            ],
        },
        {
            // A submission has no user, so only a rule of the organization matches. The answers are dynamic fields
            // (`fields.<key>`) of the form that the rule names in its trigger config.
            id: 'form-submitted',
            label: 'A web form is sent',
            collection: 'core/form_submissions',
            on: 'create',
            fields: [{ key: 'created', label: 'Sent at' }],
        },
    ],
    actions: [
        {
            id: 'apply-label',
            label: 'Apply label',
            kind: 'record-op',
            collection: 'core/label_assignments',
            op: {
                type: 'create',
                set: {
                    label: { param: 'label' },
                    record_id: { context: 'record-id' },
                    collection: { context: 'collection' },
                    user: { context: 'owner' },
                },
            },
            params: [{ key: 'label', field: 'label' }],
        },
        {
            id: 'notify',
            label: 'Send me a notification',
            kind: 'native',
            params: [
                // A notification needs a title. Without the mark, a rule with no title saves, and fails at each run
                { key: 'title', type: 'text', required: true },
                { key: 'body', type: 'text' },
                { key: 'url', type: 'text', label: 'Link (optional)' },
            ],
        },
        {
            // With it, each trigger of each package can start work in another system. It is in core, so that each
            // installation has it.
            id: 'post-webhook',
            label: 'Post to a webhook',
            kind: 'native',
            params: [
                { key: 'url', type: 'text', label: 'URL', required: true },
                // It signs the body, so that the receiver knows who sent it. Each destination has its own, so it is
                // a param and not a setting.
                { key: 'secret', type: 'text', label: 'Signing secret (optional)', secret: true },
            ],
        },
        {
            // It is in core, so that an installation with no mail package has it too
            id: 'send-email',
            label: 'Send an email',
            kind: 'native',
            params: [
                { key: 'to', type: 'text', label: 'To', recipient: true, required: true },
                { key: 'subject', type: 'text', label: 'Subject' },
                { key: 'body', type: 'text', label: 'Body' },
            ],
        },
    ],
}
