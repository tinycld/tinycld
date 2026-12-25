import { hooks, type Rec, reject, type Tx } from 'ferrobase:server'
import { ensureDefaultForm } from '@tinycld/core/server/internal/forms/default-form'
import { formHost } from '@tinycld/core/server/internal/forms/hosts'
import { hasRows } from '@tinycld/core/server/internal/has-rows'
import { keyFromLabel } from '@tinycld/core/shared/internal/lib/forms/builder/key'
import { definitionProblems } from '@tinycld/core/shared/internal/lib/forms/check-definition'
import {
    DEFINITION_MAX_BYTES,
    isDefinitionTooLarge,
} from '@tinycld/core/shared/internal/lib/forms/definition-size'
import { reconcileDefinition } from '@tinycld/core/shared/internal/lib/forms/reconcile'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'

// The checks of each saved form. They run for every write, also one with full authority, so that no seed, import or
// function stores a form that the app cannot open. The schema has no limit of a length, so the hooks have them.

const NAME_MAX = 120
const HOST_MAX = 120
const SLUG_MAX = 60
const SLUG = /^[a-z][a-z0-9_-]*$/
/** The most values that one `_in` can have. */
const SLUGS_PER_QUERY = 100

type Form = Rec<'core/forms'>

/** The limits of the row. It gives the host of the form. */
function checkRow(
    { name, host, slug, is_default, archived }: Form,
    operation: 'create' | 'update'
): FormHostDef {
    const length = [...name].length
    if (length === 0 || length > NAME_MAX) {
        throw reject('invalid_name', `Give a name of 1 to ${NAME_MAX} characters.`, {
            field: 'name',
        })
    }
    if ([...host].length > HOST_MAX) {
        throw reject('invalid_host', `A form host has at most ${HOST_MAX} characters.`, {
            field: 'host',
        })
    }
    // An empty slug of a new form takes one from the name
    const isFromName = operation === 'create' && slug === ''
    if (!isFromName && (slug.length > SLUG_MAX || !SLUG.test(slug))) {
        throw reject(
            'invalid_slug',
            `A slug has at most ${SLUG_MAX} characters: lowercase letters, digits, _ and -, starting with a letter.`,
            { field: 'slug' }
        )
    }
    const found = formHost(host)
    if (found === undefined) {
        throw reject('unknown_host', 'No installed package provides this form host.', {
            field: 'host',
        })
    }
    if (is_default && archived) {
        throw reject(
            'default_unarchivable',
            'The default form cannot be archived. Make another form the default first.',
            { field: 'archived' }
        )
    }
    return found
}

function checkSize(json: string) {
    if (!isDefinitionTooLarge(json)) return
    throw reject(
        'definition_too_large',
        `The definition is too large. It can have at most ${DEFINITION_MAX_BYTES / 1024} KB.`,
        { field: 'definition' }
    )
}

/**
 * The definition to store. `json` is the JSON text of `value`. A refusal names the first problem; the builder shows all
 * of them before it saves.
 */
function checkedDefinition(value: unknown, json: string, host: FormHostDef): FormDefinition {
    // Before any parse, which takes long for a large value
    checkSize(json)
    const { definition, problems } = definitionProblems(value, host)
    if (definition !== null) {
        // The schema adds its defaults, and the stored text has the limit too
        checkSize(JSON.stringify(definition))
        return definition
    }
    const [field = 'definition', message = 'The definition is not valid.'] =
        Object.entries(problems)[0] ?? []
    throw reject('invalid_definition', message, { field })
}

const isSlugTaken = (db: Tx, host: string, slug: string) =>
    hasRows(db, 'core/forms', { host: { _eq: host }, slug: { _eq: slug } })

// The client takes a slug from the forms that it has, so two users who add a form of one name at the same time send the
// same one. A write holds the only writer, so no other form comes between this check and the insert.
async function freeSlug(db: Tx, host: string, base: string) {
    const numbered = (n: number) => {
        const suffix = n === 1 ? '' : `_${n}`
        return `${base.slice(0, SLUG_MAX - suffix.length)}${suffix}`
    }
    for (let first = 1; ; first += SLUGS_PER_QUERY) {
        const slugs = Array.from({ length: SLUGS_PER_QUERY }, (_, index) => numbered(first + index))
        // The groups have only the slugs: a whole row has a definition, which can be large
        const found = await db.aggregate('core/forms', {
            where: { host: { _eq: host }, slug: { _in: slugs } },
            groupBy: ['slug'],
            measures: [{ fn: 'count', as: 'count' }],
        })
        const taken = new Set(found.map(({ group }) => String(group[0])))
        const free = slugs.find(slug => !taken.has(slug))
        if (free !== undefined) return free
    }
}

async function clearOtherDefaults(db: Tx, { id, host }: Form) {
    const others = await db.find('core/forms', {
        where: { host: { _eq: host }, is_default: { _eq: true }, id: { _neq: id } },
    })
    for (const other of others) await db.update('core/forms', other.id, { is_default: false })
}

hooks.before('core/forms', 'create', async ({ record, db }) => {
    const host = checkRow(record, 'create')
    record.definition = checkedDefinition(
        record.definition,
        JSON.stringify(record.definition),
        host
    )
    if (record.is_default) {
        await clearOtherDefaults(db, record)
    } else {
        // Before the slug of this form, so that the default form has the slug of the host
        await ensureDefaultForm(db, host)
    }
    record.slug = await freeSlug(db, record.host, record.slug || keyFromLabel(record.name))
})

/**
 * True when the write only takes the default flag from a form, as the write of a new default does. The form itself does
 * not change, so a definition that is not valid now does not stop the new default.
 */
function isOnlyDefaultCleared(record: Form, old: Form, isSameDefinition: boolean) {
    const fields = ['host', 'name', 'slug', 'archived', 'position'] as const
    return (
        old.is_default &&
        !record.is_default &&
        isSameDefinition &&
        fields.every(field => record[field] === old[field])
    )
}

hooks.before('core/forms', 'update', async ({ record, old, db }) => {
    // The JSON text of a large definition takes time, so each one is made once
    const sent = JSON.stringify(record.definition)
    const isSameDefinition = sent === JSON.stringify(old.definition)
    if (isOnlyDefaultCleared(record, old, isSameDefinition)) return
    if (record.host !== old.host) {
        throw reject('host_immutable', 'A form cannot move to another record type.', {
            field: 'host',
        })
    }
    const host = checkRow(record, 'update')
    // A new form takes a free slug by itself. Here a person chose it, so they choose again
    if (record.slug !== old.slug && (await isSlugTaken(db, record.host, record.slug))) {
        throw reject('slug_taken', 'Another form has this slug. Give another one.', {
            field: 'slug',
        })
    }
    // A stored definition follows the built-ins that its host has now, and this save stores the result.
    // `reconcileDefinition` gives the old object itself when it changes nothing
    const definition = isSameDefinition
        ? reconcileDefinition(old.definition, host)
        : record.definition
    // A write that changes nothing in the definition does not check it: the check takes most of the time of a hook.
    // It also leaves a definition that would be above the limit: a form from before the limit stays usable
    if (definition !== old.definition) {
        const json = isSameDefinition ? JSON.stringify(definition) : sent
        if (!isSameDefinition || !isDefinitionTooLarge(json)) {
            record.definition = checkedDefinition(definition, json, host)
        }
    }
    if (record.is_default && !old.is_default) await clearOtherDefaults(db, record)
})

hooks.before('core/forms', 'delete', async ({ record, db }) => {
    if (record.is_default) {
        throw reject(
            'default_undeletable',
            'The default form cannot be deleted. Make another form the default first.',
            { field: 'id' }
        )
    }
    // Only for the submissions of core. The collection of another package is not in the reach of core: its relation
    // refuses the delete (`onDelete: 'restrict'`)
    if (await hasRows(db, 'core/form_submissions', { form: { _eq: record.id } })) {
        throw reject('form_in_use', 'This form is in use. Archive it instead.', { field: 'id' })
    }
})

// Here and not in a `before` hook, which would also refuse the write that takes the flag from the old default
hooks.beforeCommit('core/forms', async ({ changes, db }) => {
    const touched = new Set(changes.flatMap(({ record, old }) => (record ?? old)?.host ?? []))
    for (const host of touched) {
        const defaults = await db.find('core/forms', {
            where: { host: { _eq: host }, is_default: { _eq: true } },
            limit: 2,
        })
        if (defaults.length === 1) continue
        if (await hasRows(db, 'core/forms', { host: { _eq: host } })) {
            throw reject('default_required', 'Set another form as the default first.', {
                field: 'is_default',
            })
        }
    }
})
