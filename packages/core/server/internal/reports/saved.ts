// What the server does when a report is saved. The rules of the schema run before these hooks.

import { hooks, type Rec, reject } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { MOST_DEFINITION_BYTES } from '@tinycld/core/shared/reports/limits'

const MOST_TITLE = 200
const MOST_DESCRIPTION = 2_000
/** The field `source` has an index. */
const MOST_SOURCE = 200

type Report = Rec<'core/reports'>

// The limits count characters, and `length` counts an emoji as two
const lengthOf = (text: string) => Array.from(text).length

function sourceOf(spec: unknown) {
    if (typeof spec !== 'object' || spec === null || !('source' in spec)) return null
    const { source } = spec
    return typeof source === 'string' && source.trim() !== '' ? source : null
}

const bytesOf = (text: string) => new TextEncoder().encode(text).length

/**
 * Checks a new definition with the JSON text `text`, and sets the fields that follow from it. Also for server code: a seed
 * or a shipped report with a wrong definition must fail there, and not at the first save of a user.
 */
function takeSpec(record: Report, text: string, isOfPerson: boolean) {
    const name = isOfPerson ? 'a report' : `the report ${record.shipped_key ?? record.id}`
    // First, because the other work costs time for a large definition. A text has at least as many bytes as characters
    if (text.length > MOST_DEFINITION_BYTES || bytesOf(text) > MOST_DEFINITION_BYTES) {
        const message = `The definition of ${name} has at most ${MOST_DEFINITION_BYTES / 1024} KiB.`
        throw reject('spec_too_large', message, { field: 'spec' })
    }
    const source = sourceOf(record.spec)
    if (source === null) {
        const message = `The definition of ${name} needs a source.`
        throw reject('invalid_spec', message, { field: 'spec' })
    }
    if (lengthOf(source) > MOST_SOURCE) {
        const message = `The source of ${name} has at most ${MOST_SOURCE} characters.`
        throw reject('invalid_spec', message, { field: 'spec' })
    }
    record.source = source
    record.spec_size = bytesOf(text)
}

/** Refuses the texts that a person may not save. */
function checkTexts(record: Report, old: Report | null) {
    if (record.title !== old?.title) {
        // The types of a record give each field as absent too
        record.title = (record.title ?? '').trim()
        if (record.title === '') {
            throw reject('title_required', 'A report needs a title.', { field: 'title' })
        }
        if (lengthOf(record.title) > MOST_TITLE) {
            throw reject('title_too_long', 'A title has at most 200 characters.', {
                field: 'title',
            })
        }
    }
    const description = record.description ?? ''
    if (description !== (old?.description ?? '') && lengthOf(description) > MOST_DESCRIPTION) {
        throw reject('description_too_long', 'A description has at most 2,000 characters.', {
            field: 'description',
        })
    }
}

hooks.before('core/reports', 'create', ({ record, user, authority }) => {
    const isOfPerson = authority === 'user'
    takeSpec(record, JSON.stringify(record.spec), isOfPerson)
    // Server code can give another time, such as a seed. 0 is the default of the schema
    if (isOfPerson || record.updated === 0) record.updated = Date.now()
    if (!isOfPerson) return
    checkTexts(record, null)
    // In a job, `db.as` acts for a person and gives no `user` here. So such code must not publish: nobody would be named
    record.published_by = record.published ? (user?.id ?? null) : null
})

// Server code gives its own `updated`, `published_by` and `broken`, and can change `owner`: the delete of a user does
hooks.before('core/reports', 'update', ({ record, old, user, authority }) => {
    const isOfPerson = authority === 'user'
    const text = JSON.stringify(record.spec)
    // The same definition with its keys in another order has another text too. That matters only for `broken`
    const isNewText = text !== JSON.stringify(old.spec)
    if (isNewText) takeSpec(record, text, isOfPerson)
    if (!isOfPerson) return
    // The rules let an owner who is also in an editor group of the report do it
    if (record.owner !== old.owner) {
        throw reject('read_only', 'The owner of a report does not change.', { field: 'owner' })
    }
    if (isNewText) {
        // `isSame` is slow for a large definition, so not for each save
        const isBroken = (record.broken ?? null) !== null
        if (isBroken && !isSame(record.spec, old.spec)) record.broken = null
    }
    checkTexts(record, old)
    record.updated = Date.now()
    if (record.published !== old.published) {
        record.published_by = record.published ? (user?.id ?? null) : null
    }
})
