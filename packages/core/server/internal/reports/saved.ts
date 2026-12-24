// What the server does when a report is saved. The rules of the schema run before these hooks.

import { hooks, type Rec, reject } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'

const MOST_TITLE = 200
const MOST_DESCRIPTION = 2_000
/**
 * The bytes of the JSON text of a definition. An interim for G118 in FERROBASE-GAPS.md: Ferrobase copies the whole record
 * into and out of each hook, and the hooks have 100 ms. 256 KiB of empty objects passes that time, and then the user
 * waits 30 s and gets no reason.
 */
const MOST_SPEC = 128 * 1024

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
 * Call it before each other work with a new definition. Also for server code: a seed or a shipped report over the limit
 * must fail there, and not at the first save of a user.
 */
function checkSize({ id, shipped_key }: Report, text: string, isOfPerson: boolean) {
    // A text has at least as many bytes as characters
    if (text.length <= MOST_SPEC && bytesOf(text) <= MOST_SPEC) return
    const name = isOfPerson ? 'a report' : `the report ${shipped_key ?? id}`
    const message = `The definition of ${name} has at most ${MOST_SPEC / 1024} KiB.`
    throw reject('spec_too_large', message, { field: 'spec' })
}

/** Sets the fields that follow from `spec`, also for server code, so that `spec_size` is true for each report. */
function describeSpec(record: Report, text: string) {
    record.source = sourceOf(record.spec)
    record.spec_size = bytesOf(text)
}

function checkSource({ source }: Report) {
    if (source !== null) return
    throw reject('invalid_spec', 'The definition of a report needs a source.', { field: 'spec' })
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
    const text = JSON.stringify(record.spec)
    checkSize(record, text, isOfPerson)
    describeSpec(record, text)
    // Server code can give another time, such as a seed. 0 is the default of the schema
    if (isOfPerson || record.updated === 0) record.updated = Date.now()
    if (!isOfPerson) return
    checkSource(record)
    checkTexts(record, null)
    record.published_by = record.published ? (user?.id ?? null) : null
})

// Server code gives its own `updated`, `published_by` and `broken`, and can change `owner`: the delete of a user does
hooks.before('core/reports', 'update', ({ record, old, user, authority }) => {
    const isOfPerson = authority === 'user'
    const text = JSON.stringify(record.spec)
    // The same definition with its keys in another order has another text too. That matters only for `broken`
    const isNewText = text !== JSON.stringify(old.spec)
    if (isNewText) {
        checkSize(record, text, isOfPerson)
        describeSpec(record, text)
    }
    if (!isOfPerson) return
    // The rules let an owner who is also in an editor group of the report do it
    if (record.owner !== old.owner) {
        throw reject('read_only', 'The owner of a report does not change.', { field: 'owner' })
    }
    if (isNewText) {
        checkSource(record)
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
