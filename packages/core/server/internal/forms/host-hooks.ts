// The hooks of the collection of a form host. A package binds them, because core cannot hook a collection of a package
// that is not its peer. So this file takes `reject` and `log` from the package, and works with the `db` of its hook.
import type { log as serverLog, reject as serverReject, Tx } from 'ferrobase:server'
import {
    type Checked,
    checkHostRecord,
    fieldsOf,
    own,
    type Row,
    recordValues,
} from '@tinycld/core/server/internal/forms/check-record'
import { ensureDefaultForm } from '@tinycld/core/server/internal/forms/default-form'
import { storedDefinition } from '@tinycld/core/server/internal/forms/stored-definition'
import { computeValues } from '@tinycld/core/shared/internal/lib/forms/compute'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'

export interface HostHookDeps {
    reject: typeof serverReject
    log: typeof serverLog
}

interface HookContext {
    record: Row
    /** Null for a write with full authority. */
    user: { readonly id: string } | null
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
    return storedDefinition(form.definition) ?? 'unreadable'
}

/** Puts the stored value of each custom key back into the write. */
function keepStored(host: FormHostDef, record: Row, old: Row | null, keys: string[]) {
    const incoming = fieldsOf(host, record)
    // A column that is no object is refused by the check
    if (incoming === null || keys.length === 0) return
    const stored = old === null ? {} : (fieldsOf(host, old) ?? {})
    const fields = { ...incoming }
    let isChanged = false
    for (const key of keys) {
        const hasStored = Object.hasOwn(stored, key)
        if (hasStored === Object.hasOwn(fields, key) && own(stored, key) === own(fields, key)) {
            continue
        }
        if (hasStored) fields[key] = stored[key]
        else delete fields[key]
        isChanged = true
    }
    if (isChanged) record[host.fieldsColumn] = fields
}

/** The custom fields whose text an editor room writes. No client can write them: its copy can be older than the room. */
const roomKeys = (definition: FormDefinition) =>
    definition.fields.flatMap(f => ('collaborative' in f && f.collaborative ? [f.key] : []))

/**
 * A computed value that reads the rows of a table of the host is of the code of the package: the write of a client does
 * not have the rows.
 */
function keepHostValues(host: FormHostDef, def: FormDefinition, record: Row, old: Row | null) {
    const { skipped } = computeValues(def, host, recordValues(host, def, record))
    const custom: string[] = []
    for (const f of def.fields) {
        if (!skipped.has(f.key)) continue
        if (f.kind !== 'builtin') custom.push(f.key)
        // A computed value is a number, so a new record starts at 0
        else record[f.key] = old === null ? 0 : old[f.key]
    }
    keepStored(host, record, old, custom)
}

/**
 * The hooks that check each write of the collection of `host`, and compute its values:
 * `hooks.before(address, 'create', formHostHooks({ reject, log }, host).create)`, and the same for `update`.
 */
export function formHostHooks({ reject, log }: HostHookDeps, host: FormHostDef): HostHooks {
    const { formColumn } = host

    const unreadable = () =>
        reject('unreadable_form', 'The form of this record cannot be read.', { field: formColumn })

    async function siblings(db: Tx) {
        const forms = await db.find('core/forms', {
            where: { host: { _eq: host.key } },
            orderBy: [
                { field: 'position', direction: 'asc' },
                { field: 'id', direction: 'asc' },
            ],
        })
        return forms.flatMap(form => {
            const definition = storedDefinition(form.definition)
            if (definition === null) log.warn('forms.definition', 'unreadable', { form: form.id })
            return definition ?? []
        })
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

    /** What a client cannot write. The room and the code of the package write it with full authority. */
    async function keepServerValues(db: Tx, record: Row, old: Row | null, form: FormDefinition) {
        if (old !== null) {
            // A record from before its host had forms has the default one
            const id = old[formColumn] || (await ensureDefaultForm(db, host))
            const stored = id === record[formColumn] ? form : await definitionOf(db, host, id)
            // With no stored form, nothing shows which keys the room has
            if (typeof stored === 'string') throw unreadable()
            keepStored(host, record, old, roomKeys(stored))
        }
        keepHostValues(host, form, record, old)
    }

    async function checkPeople(db: Tx, people: Checked['people']) {
        for (const { key, label, ids } of people) {
            for (const id of ids) {
                // The `db` of a `before` hook has full authority, so a user that it does not give does not exist
                const found = await db.get('users', id)
                if (found !== null && !found.deleted) continue
                log.warn('forms.person', 'a write names no user', { user: id, field: key })
                throw reject('unknown_user', `${label} names a person who is not a user.`, {
                    field: key,
                })
            }
        }
    }

    async function check({ record, user, db }: HookContext, old: Row | null) {
        record[formColumn] ||= await ensureDefaultForm(db, host)
        const definition = await formOf(db, record)
        if (user !== null) await keepServerValues(db, record, old, definition)
        const checked = await checkHostRecord({
            host,
            definition,
            siblings: () => siblings(db),
            record,
            old,
        })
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
