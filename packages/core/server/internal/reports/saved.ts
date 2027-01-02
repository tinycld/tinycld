// What the server does when a report is saved. The rules of the schema run before these hooks.

import { hooks, jsonBytes, type Rec, reject } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { providedReports } from '@tinycld/core/server/internal/reports/entries'
import { guestPackageOf } from '@tinycld/core/server/internal/reports/guest-package'
import { specOf } from '@tinycld/core/server/internal/reports/stored'
import {
    hasTooManyParts,
    MOST_DEFINITION_BYTES,
    MOST_DEFINITION_PARTS,
    MOST_DESCRIPTION,
    MOST_TITLE,
} from '@tinycld/core/shared/internal/reports/limits'
import { contentVersion } from '@tinycld/core/shared/internal/reports/version'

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

/**
 * Whether a write changes the definition. The hook pays for the parse of a large one, so first the sizes, which cost none.
 * With `isMove`, the same size is the same definition. So server code must not change the owner and the definition in one
 * write: a new definition of the same size would get no check and no source.
 */
function isNewSpec(record: Report, old: Report, isMove: boolean) {
    if (jsonBytes(record, 'spec') !== jsonBytes(old, 'spec')) return true
    // The same definition with its keys in another order is no change
    return !isMove && !isSame(record.spec, old.spec)
}

const isBroken = ({ broken }: Report) => (broken ?? null) !== null

/** The report in the text of a refusal. Server code can write many, so it gets the name. */
const nameOf = (record: Report, isOfPerson: boolean) =>
    isOfPerson ? 'a report' : `the report ${record.shipped_key ?? record.id}`

/**
 * Checks a new definition, and sets the source that follows from it. Also for server code: a seed or a shipped report with a
 * wrong definition must fail there, and not at the first save of a user.
 */
function takeSpec(record: Report, isOfPerson: boolean) {
    const name = nameOf(record, isOfPerson)
    // First, because it does not parse the definition
    if (jsonBytes(record, 'spec') > MOST_DEFINITION_BYTES) {
        const message = `The definition of ${name} has at most ${MOST_DEFINITION_BYTES / 1024} KiB.`
        throw reject('spec_too_large', message, { field: 'spec' })
    }
    if (hasTooManyParts(record.spec)) {
        // `toLocaleString` has no groups of digits in the server runtime
        const most = `${MOST_DEFINITION_PARTS / 1000},000 names and values`
        const message = `The definition of ${name} has at most ${most}. Remove some of its columns, filters or groups.`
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
}

/**
 * Checks the title and the description, also of server code: see `takeSpec`. Only a text that changes: the delete of a user
 * gives an old report with a longer text to its new owner.
 */
function checkTexts(record: Report, old: Report | null, isOfPerson: boolean) {
    const name = nameOf(record, isOfPerson)
    if (record.title !== old?.title) {
        // The types of a record give each field as absent too
        record.title = (record.title ?? '').trim()
        if (record.title === '') {
            const message = `${name.charAt(0).toUpperCase()}${name.slice(1)} needs a title.`
            throw reject('title_required', message, { field: 'title' })
        }
        if (lengthOf(record.title) > MOST_TITLE) {
            const message = `The title of ${name} has at most 200 characters.`
            throw reject('title_too_long', message, { field: 'title' })
        }
    }
    const description = record.description ?? ''
    if (description !== (old?.description ?? '') && lengthOf(description) > MOST_DESCRIPTION) {
        const message = `The description of ${name} has at most 2,000 characters.`
        throw reject('description_too_long', message, { field: 'description' })
    }
}

/**
 * `published_by` is set exactly on a published report, also after a write of server code: the update rule of a manager
 * reads it. With no person who publishes, as in a shipped report, it names the owner.
 */
function keepPublisher(record: Report) {
    record.published_by = record.published ? (record.published_by ?? record.owner) : null
}

/** For each write, also of server code, so the field never says more than the row does. */
function keepGuestPackage(record: Report) {
    record.guest_package = guestPackageOf(record, providedReports().shipped)
}

hooks.before('core/reports', 'create', ({ record, user, authority }) => {
    const isOfPerson = authority === 'user'
    takeSpec(record, isOfPerson)
    // Server code can give another time, such as a seed. 0 is the default of the schema
    if (isOfPerson || record.updated === 0) record.updated = Date.now()
    checkTexts(record, null, isOfPerson)
    if (isOfPerson) record.published_by = record.published ? (user?.id ?? null) : null
    keepPublisher(record)
    keepGuestPackage(record)
})

// The next build would make a shipped report again. One that cannot run can go, such as after its package is gone
hooks.before('core/reports', 'delete', ({ record, authority }) => {
    if (authority !== 'user' || !record.shipped_key || isBroken(record)) return
    const message =
        'This report ships with a package. An admin who owns or edits it can unpublish it instead.'
    throw reject('shipped', message, { field: 'shipped_key' })
})

/**
 * A save of the builder sends the version that it knows (`version.ts`). The hook is in the transaction of the write, so no
 * other save can come between this check and the write.
 */
function checkKnownVersion(record: Report, old: Report) {
    const sent = record.updated ?? 0
    if (sent >= 0) return
    const { title, description } = old
    const version = contentVersion({ title, description, spec: specOf(old) })
    if (-sent !== version) {
        // A refusal has no other place for a value than `field`. The builder sends it with "Overwrite"
        throw reject('changed_elsewhere', 'This report changed after you opened it.', {
            field: String(version),
        })
    }
}

// Server code gives its own `updated`, `published_by` and `broken`, and can change `owner`: the delete of a user does
hooks.before('core/reports', 'update', ({ record, old, user, authority }) => {
    const isOfPerson = authority === 'user'
    if (isOfPerson) checkKnownVersion(record, old)
    const isNew = isNewSpec(record, old, !isOfPerson && record.owner !== old.owner)
    if (isNew) takeSpec(record, isOfPerson)
    checkTexts(record, old, isOfPerson)
    keepGuestPackage(record)
    if (!isOfPerson) return keepPublisher(record)
    // The rules let an owner who is also in an editor group of the report do it
    if (record.owner !== old.owner) {
        throw reject('read_only', 'The owner of a report does not change.', { field: 'owner' })
    }
    if (isNew && isBroken(record)) record.broken = null
    record.updated = Date.now()
    if (record.published !== old.published) {
        record.published_by = record.published ? (user?.id ?? null) : null
    }
    keepPublisher(record)
})
