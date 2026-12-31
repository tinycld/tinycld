// The hooks of the collection of a form host. A package binds them, because core cannot hook a collection of a package
// that is not its peer. So this file takes `reject` and `log` from the package, and works with the `db` of its hook.
import type { HookAuthority, log as serverLog, reject as serverReject, Tx } from 'ferrobase:server'
import {
    type Checked,
    checkHostRecord,
    fieldsOf,
    own,
    type Row,
} from '@tinycld/core/server/internal/forms/check-record'
import { ensureDefaultForm } from '@tinycld/core/server/internal/forms/default-form'
import { countFilesOf, isEachFileRowIn } from '@tinycld/core/server/internal/forms/host-files'
import { storedDefinition } from '@tinycld/core/server/internal/forms/stored-definition'
import { fileFieldsOf, fileIdsOf } from '@tinycld/core/shared/internal/lib/forms/file-fields'
import { NOT_IN_FORM } from '@tinycld/core/shared/internal/lib/forms/messages'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { type FormHostDef, findBuiltin } from '@tinycld/core/shared/lib/forms/host'

type Files = NonNullable<FormHostDef['files']>

const SIBLING_PAGE = 10

/** A built-in has its value in a column of the record, a custom field in the JSON column. */
function fileValueIn(host: FormHostDef, key: string, isColumn: boolean, row: Readonly<Row>) {
    return isColumn ? row[key] : own(fieldsOf(host, row) ?? {}, key)
}

/**
 * The ids that a write adds to each file field of the record, and those that it takes out of it. An id is new when it is
 * new to the field as a file field: a field that was a text in the form before the write had no file, whatever it said.
 */
function fileIdChanges(
    host: FormHostDef,
    definition: FormDefinition,
    oldDefinition: FormDefinition | null,
    record: Row,
    old: Row | null
) {
    const wereFiles = new Set(
        oldDefinition === null ? [] : fileFieldsOf(host, oldDefinition).map(field => field.key)
    )
    return fileFieldsOf(host, definition).flatMap(({ key, isColumn }) => {
        const before = new Set(
            old !== null && wereFiles.has(key)
                ? fileIdsOf(fileValueIn(host, key, isColumn, old))
                : []
        )
        const now = new Set(fileIdsOf(fileValueIn(host, key, isColumn, record)))
        const added = [...now].filter(id => !before.has(id))
        const dropped = [...before].filter(id => !now.has(id))
        if (added.length === 0 && dropped.length === 0) return []
        return { key, column: isColumn ? key : `${host.fieldsColumn}.${key}`, added, dropped }
    })
}

export interface HostHookDeps {
    reject: typeof serverReject
    log: typeof serverLog
}

interface HookContext {
    record: Row
    /** `user` when the rules of a user ran for the write, as for each write of a client. `full` when no rule ran. */
    authority: HookAuthority
    db: Tx
}

export interface CommitContext {
    changes: readonly { record: Readonly<Row> | null; old: Readonly<Row> | null }[]
    authority: HookAuthority
    db: Tx
}

/** What one write did to the rows of the files of one field of one record. */
interface TouchedField {
    recordId: string
    field: string
    deleted: string[]
    hasNew: boolean
}

function touchedFields(
    files: NonNullable<FormHostDef['files']>,
    changes: CommitContext['changes']
) {
    const touched = new Map<string, TouchedField>()
    const at = (row: Readonly<Row>) => {
        const recordId = String(row[files.recordColumn] ?? '')
        const field = String(row[files.fieldColumn] ?? '')
        const key = JSON.stringify([recordId, field])
        const found = touched.get(key) ?? { recordId, field, deleted: [], hasNew: false }
        touched.set(key, found)
        return found
    }
    for (const { record, old } of changes) {
        const now = record === null ? null : at(record)
        const before = old === null ? null : at(old)
        // A deleted row, and one that a rule of the package lets move, leave the field that they were in
        if (before !== null && before !== now) before.deleted.push(String(old?.id))
        if (now !== null) now.hasNew = true
    }
    return touched.values()
}

export interface HostHooks {
    create(context: HookContext): Promise<void>
    update(context: HookContext & { old: Readonly<Row> }): Promise<void>
    /**
     * For a host with `files`, bound with `hooks.beforeCommit`: each id that a client puts in a file field is of a row of
     * this record and this field. At the commit, because the rows of a new record come after it in the same write.
     */
    commit(context: CommitContext): Promise<void>
    /**
     * For a host with `files`, bound with `hooks.beforeCommit` on the collection of the files: after a write of a client,
     * a record names no row that is gone, and a file field names each of its rows. So a single field has one row, and of
     * two people who change one field at the same time, the second is refused and loses no file of the first.
     */
    commitFiles(context: CommitContext): Promise<void>
}

/** The definition of a form of the host; `'unknown'` for no such form, `'unreadable'` for one the checks cannot read. */
async function definitionOf(db: Tx, host: FormHostDef, id: unknown) {
    const form = typeof id === 'string' ? await db.get('core/forms', id) : null
    if (form === null || form.host !== host.key) return 'unknown'
    return storedDefinition(form.definition, host) ?? 'unreadable'
}

/**
 * The hooks that check each write of the collection of `host`, and compute its values:
 * `hooks.before(address, 'create', formHostHooks({ reject, log }, host).create)`, and the same for `update`.
 *
 * A computed built-in column over rows, or one that reads such a column, has no guard here: the collection of the host
 * must have `fieldRules: { <column>: { write: () => or() } }`, or a client can set it.
 *
 * A write with the rights of a user cannot set a value of the server in the JSON column or the text of an editor room:
 * one of a client, and also one of `ctx.db` and `db.as(user)`. A write with full authority can, as for a field rule:
 * one of `ctx.admin.db`, and of the `db` of a hook or a job. So can a `before` hook that the package registers after
 * these: it changes `record`, and nothing checks the value.
 */
export function formHostHooks({ reject, log }: HostHookDeps, host: FormHostDef): HostHooks {
    const { formColumn } = host

    const unreadable = () =>
        reject('unreadable_form', 'The form of this record cannot be read.', { field: formColumn })

    // In pages: the forms of a host can be many and large, and a check can know its answer from the first of them
    async function* siblings(db: Tx) {
        let after: { position: number; id: string } | undefined
        for (;;) {
            const forms = await db.find('core/forms', {
                where: {
                    host: { _eq: host.key },
                    ...(after && {
                        _or: [
                            { position: { _gt: after.position } },
                            { position: { _eq: after.position }, id: { _gt: after.id } },
                        ],
                    }),
                },
                orderBy: [
                    { field: 'position', direction: 'asc' },
                    { field: 'id', direction: 'asc' },
                ],
                fields: ['position', 'definition'],
                limit: SIBLING_PAGE,
            })
            for (const form of forms) {
                const definition = storedDefinition(form.definition, host)
                if (definition === null)
                    log.warn('forms.definition', 'unreadable', { form: form.id })
                yield definition
            }
            const last = forms.at(-1)
            if (forms.length < SIBLING_PAGE || last === undefined) return
            after = { position: last.position, id: last.id }
        }
    }

    async function formOf(db: Tx, record: Row) {
        const found = await definitionOf(db, host, record[formColumn])
        if (found === 'unknown') {
            throw reject('unknown_form', 'This form does not belong to this record type.', {
                field: formColumn,
            })
        }
        if (found === 'unreadable') throw unreadable()
        return found
    }

    /** The form of the record before the write. */
    async function oldFormOf(db: Tx, record: Row, old: Row, form: FormDefinition) {
        // A record from before its host had forms has the default one
        const id = old[formColumn] || (await ensureDefaultForm(db, host))
        const stored = id === record[formColumn] ? form : await definitionOf(db, host, id)
        // With no stored form, nothing shows which keys are of the server
        if (typeof stored === 'string') throw unreadable()
        return stored
    }

    async function checkPeople(db: Tx, people: Checked['people']) {
        const ids = [...new Set(people.flatMap(person => person.ids))]
        if (ids.length === 0) return
        // The `db` of a `before` hook has full authority, so a user that it does not give does not exist. The groups have
        // only the ids: 100 whole rows with a large `metadata` take much of the time and of the memory of the hook
        const found = await db.aggregate('users', {
            where: { id: { _in: ids }, deleted: { _eq: false } },
            groupBy: ['id'],
            measures: [{ fn: 'count', as: 'count' }],
        })
        const users = new Set(found.map(({ group }) => String(group[0])))
        for (const { key, label, ids: named } of people) {
            const unknown = named.find(id => !users.has(id))
            if (unknown === undefined) continue
            log.warn('forms.person', 'a write names no user', { user: unknown, field: key })
            throw reject('unknown_user', `${label} names a person who is not a user.`, {
                field: key,
            })
        }
    }

    async function check({ record, authority, db }: HookContext, old: Row | null) {
        record[formColumn] ||= await ensureDefaultForm(db, host)
        const definition = await formOf(db, record)
        const isTrusted = authority === 'full'
        const oldForm =
            isTrusted || old === null ? null : await oldFormOf(db, record, old, definition)
        const checked = await checkHostRecord({
            host,
            definition,
            siblings: () => siblings(db),
            record,
            old,
            client: isTrusted ? null : { oldForm },
            hasSizeLimit: true,
        })
        if (checked.isUnreadable) throw unreadable()
        const [problem] = Object.entries(checked.errors)
        if (problem !== undefined) {
            const [field, message] = problem
            const reason = checked.notInForm === undefined ? 'invalid_record' : NOT_IN_FORM
            throw reject(reason, message, { field })
        }
        await checkPeople(db, checked.people)
        const { missing } = checked
        if (missing.length > 0) {
            log.debug('forms.record', 'kept the values of fields that the form does not have', {
                record: record.id,
                keys: missing,
            })
        }
        for (const [column, value] of Object.entries(checked.record)) {
            if (value !== record[column]) record[column] = value
        }
    }

    async function checkFileValues(db: Tx, record: Row, old: Row | null) {
        const definition = await definitionOf(db, host, record[formColumn])
        // The `before` hook refuses such a write; with no definition nothing says which fields hold files
        if (typeof definition === 'string' || host.files === undefined) return
        let oldDefinition: FormDefinition | null = definition
        if (old !== null && old[formColumn] !== record[formColumn]) {
            const stored = await definitionOf(db, host, old[formColumn])
            oldDefinition = typeof stored === 'string' ? null : stored
        }
        const changes = fileIdChanges(host, definition, oldDefinition, record, old)
        for (const { key, column, added, dropped } of changes) {
            const count = (ids: string[]) =>
                countFilesOf(db, host.files as Files, String(record.id), key, ids)
            if ((await count(added)) < added.length) {
                throw reject(
                    'invalid_file',
                    `${labelOf(definition, key)} names a file that is not of this record.`,
                    { field: column }
                )
            }
            // A form that was filled before the file was there: with no name in the record, the row is lost
            if ((await count(dropped)) > 0) {
                throw reject('invalid_file', changedMeanwhile(definition, key), { field: column })
            }
        }
    }

    const labelOf = (definition: FormDefinition | null, key: string) =>
        definition?.fields.find(f => f.key === key)?.label ?? key

    const changedMeanwhile = (definition: FormDefinition, key: string) =>
        `The files of ${labelOf(definition, key)} changed in the meantime. Try again.`

    async function checkFileRows(
        db: Tx,
        files: NonNullable<FormHostDef['files']>,
        { recordId, field, deleted, hasNew }: TouchedField
    ) {
        const get = db.get.bind(db) as (collection: string, id: string) => Promise<Row | null>
        const record = await get(host.collection, recordId)
        // The whole record goes, with its files
        if (record === null) return
        const isColumn = findBuiltin(host, field)?.storage === 'column'
        const named = new Set(fileIdsOf(fileValueIn(host, field, isColumn, record)))
        const stored = await definitionOf(db, host, record[formColumn])
        const definition = typeof stored === 'string' ? null : stored
        const at = { field: isColumn ? field : `${host.fieldsColumn}.${field}` }
        if (deleted.some(id => named.has(id))) {
            throw reject(
                'invalid_file',
                `${labelOf(definition, field)} still names a file that this would remove.`,
                at
            )
        }
        // Rows of a key that the form has no file field for are of the package
        if (!hasNew || definition === null) return
        if (!fileFieldsOf(host, definition).some(f => f.key === field)) return
        if (await isEachFileRowIn(db, files, recordId, field, named)) return
        throw reject('invalid_file', changedMeanwhile(definition, field), at)
    }

    return {
        create: context => check(context, null),
        update: context => check(context, context.old),
        commit: async ({ changes, authority, db }) => {
            if (authority === 'full') return
            for (const { record, old } of changes) {
                if (record !== null) await checkFileValues(db, record, old)
            }
        },
        commitFiles: async ({ changes, authority, db }) => {
            if (authority === 'full' || host.files === undefined) return
            for (const field of touchedFields(host.files, changes)) {
                await checkFileRows(db, host.files, field)
            }
        },
    }
}
