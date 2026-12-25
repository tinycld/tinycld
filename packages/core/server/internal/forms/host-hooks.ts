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
import { areFilesOf } from '@tinycld/core/server/internal/forms/host-files'
import { storedDefinition } from '@tinycld/core/server/internal/forms/stored-definition'
import { fileFieldsOf, fileIdsOf } from '@tinycld/core/shared/internal/lib/forms/file-fields'
import { NOT_IN_FORM } from '@tinycld/core/shared/internal/lib/forms/messages'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'

const SIBLING_PAGE = 10

/** The ids that a write adds to each file field of the record. */
function newFileIds(host: FormHostDef, definition: FormDefinition, record: Row, old: Row | null) {
    return fileFieldsOf(host, definition).flatMap(({ key, isColumn }) => {
        const valueIn = (row: Row | null) => {
            if (row === null) return undefined
            return isColumn ? row[key] : own(fieldsOf(host, row) ?? {}, key)
        }
        const before = new Set(fileIdsOf(valueIn(old)))
        const ids = fileIdsOf(valueIn(record)).filter(id => !before.has(id))
        if (ids.length === 0) return []
        return { key, column: isColumn ? key : `${host.fieldsColumn}.${key}`, ids }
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

interface CommitContext {
    changes: readonly { record: Readonly<Row> | null; old: Readonly<Row> | null }[]
    authority: HookAuthority
    db: Tx
}

export interface HostHooks {
    create(context: HookContext): Promise<void>
    update(context: HookContext & { old: Readonly<Row> }): Promise<void>
    /**
     * For a host with `files`, bound with `hooks.beforeCommit`: each id that a client puts in a file field is of a row of
     * this record and this field. At the commit, because the rows of a new record come after it in the same write.
     */
    commit(context: CommitContext): Promise<void>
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
        for (const { key, column, ids } of newFileIds(host, definition, record, old)) {
            if (await areFilesOf(db, host.files, String(record.id), key, ids)) continue
            const label = definition.fields.find(f => f.key === key)?.label ?? key
            throw reject('invalid_file', `${label} names a file that is not of this record.`, {
                field: column,
            })
        }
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
    }
}
