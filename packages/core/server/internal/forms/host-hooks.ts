// The hooks of the collection of a form host. A package binds them, because core cannot hook a collection of a package
// that is not its peer. So this file takes `reject` and `log` from the package, and works with the `db` of its hook.
import type { HookAuthority, log as serverLog, reject as serverReject, Tx } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import {
    type Checked,
    checkHostRecord,
    fieldsOf,
    type Row,
} from '@tinycld/core/server/internal/forms/check-record'
import { ensureDefaultForm } from '@tinycld/core/server/internal/forms/default-form'
import { storedDefinition } from '@tinycld/core/server/internal/forms/stored-definition'
import { recordSizeProblem } from '@tinycld/core/shared/internal/lib/forms/record-size'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'

const SIBLING_PAGE = 10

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

export interface HostHooks {
    create(context: HookContext): Promise<void>
    update(context: HookContext & { old: Readonly<Row> }): Promise<void>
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
        // The `db` of a `before` hook has full authority, so a user that it does not give does not exist
        const found = await db.find('users', { where: { id: { _in: ids } } })
        const users = new Set(found.filter(user => !user.deleted).map(user => user.id))
        for (const { key, label, ids: named } of people) {
            const unknown = named.find(id => !users.has(id))
            if (unknown === undefined) continue
            log.warn('forms.person', 'a write names no user', { user: unknown, field: key })
            throw reject('unknown_user', `${label} names a person who is not a user.`, {
                field: key,
            })
        }
    }

    /** Before the checks, which have no time for a larger record. A stored value that stays is not refused. */
    function checkSize(definition: FormDefinition, record: Row, old: Row | null) {
        const fields = fieldsOf(host, record)
        const problem = fields === null ? null : recordSizeProblem(definition, fields)
        if (problem === null || (old !== null && isSame(fieldsOf(host, old), fields))) return
        throw reject('invalid_record', problem.message, { field: host.fieldsColumn })
    }

    async function check({ record, authority, db }: HookContext, old: Row | null) {
        record[formColumn] ||= await ensureDefaultForm(db, host)
        const definition = await formOf(db, record)
        checkSize(definition, record, old)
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
        })
        if (checked.isUnreadable) throw unreadable()
        const [problem] = Object.entries(checked.errors)
        if (problem !== undefined) {
            const [field, message] = problem
            throw reject('invalid_record', message, { field })
        }
        await checkPeople(db, checked.people)
        for (const [column, value] of Object.entries(checked.record)) {
            if (value !== record[column]) record[column] = value
        }
    }

    return {
        create: context => check(context, null),
        update: context => check(context, context.old),
    }
}
