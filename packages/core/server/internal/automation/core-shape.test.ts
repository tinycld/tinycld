import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type CompiledField, type CompiledSchema, ferrobaseSchema } from '@ferrobase/client/schema'
import coreSchema from '@tinycld/core/schema'
import coreUsers from '@tinycld/core/schema/users'
import { exposedFields, targetOf } from '@tinycld/core/server/internal/automation/checks'
import type { FieldShape, SchemaShape } from '@tinycld/core/server/internal/automation/parts'
import {
    CORE_AUTOMATION,
    CORE_PKG_SLUG,
} from '@tinycld/core/shared/internal/lib/automation/core-defs'
import { expect, test } from 'vitest'

const FILE = 'packages/core/server/internal/automation/core-shape.ts'
const COMMAND = `pnpm exec vitest run ${FILE.replace('.ts', '.test.ts')} -u`

const TYPES = {
    text: 'text',
    int: 'number',
    real: 'number',
    bool: 'boolean',
    date: 'date',
    json: 'json',
    file: 'file',
} as const

type Fields = CompiledSchema['collections'][string]['fields']

/** The fields of each collection that a definition of core can name, by address. */
const collections = new Map<string, Fields>([
    ...Object.entries(ferrobaseSchema.compiled.collections).map(
        ([name, { fields }]) => [name, fields] as const
    ),
    // With the fields that the app adds
    ['users', coreUsers.users.compiled.fields],
    ...Object.entries(coreSchema.compiled.collections).map(
        ([name, { fields }]) => [`${CORE_PKG_SLUG}/${name}`, fields] as const
    ),
])

/** A relation names a collection of core with no package. */
const addressOf = (target: string) =>
    Object.hasOwn(coreSchema.compiled.collections, target) ? `${CORE_PKG_SLUG}/${target}` : target

function shapeOf(field: CompiledField): FieldShape {
    const rule = field.read === undefined ? {} : { hasReadRule: true as const }
    if (field.type === 'enum') return { type: 'select', options: field.values, ...rule }
    if (field.type === 'relation') {
        return { type: 'relation', target: addressOf(field.target), ...rule }
    }
    return { type: TYPES[field.type], ...rule }
}

const appPackage: { ferrobase: { auth: { roles: string[] } } } = JSON.parse(
    readFileSync(join(import.meta.dirname, '../../../../../package.json'), 'utf8')
)

// Ferrobase has the role as a text, because its values are a setting. The person who makes a rule picks one from a
// list: with a text field, a role with a typing error gives a rule that never matches, and no error.
function asRole(field: FieldShape): FieldShape {
    if (field.type !== 'text') throw new Error('users.role is no text any more: remove asRole')
    return { ...field, type: 'select', options: appPackage.ferrobase.auth.roles }
}

const shapes: SchemaShape = Object.fromEntries(
    Array.from(collections, ([address, fields]) => {
        const shapesOf = Object.entries(fields).map(([key, field]) => {
            const shape = shapeOf(field)
            return [key, address === 'users' && key === 'role' ? asRole(shape) : shape]
        })
        return [address, { fields: Object.fromEntries(shapesOf) }]
    })
)

/** Only what the definitions of core name: a change of another collection then leaves the file as it is. */
function shapeOfCore(): SchemaShape {
    const { triggers = [], actions = [] } = CORE_AUTOMATION
    const ofTriggers = triggers.flatMap(trigger => {
        if ('synthetic' in trigger) return []
        const targets = exposedFields(shapes, trigger).flatMap(({ shape }) =>
            shape.type === 'relation' ? [shape.target] : []
        )
        return [trigger.collection, ...targets]
    })
    const ofActions = actions.flatMap(action => [
        ...(action.kind === 'record-op' ? [action.collection] : []),
        ...(action.params ?? []).flatMap(param => targetOf(shapes, action, param) ?? []),
    ])
    const addresses = [...new Set([...ofTriggers, ...ofActions])].sort()
    return Object.fromEntries(
        addresses.map(address => {
            const shape = shapes[address]
            if (shape === undefined) throw new Error(`core has no collection ${address}`)
            return [address, shape]
        })
    )
}

const text = (
    shape: SchemaShape
) => `// Generated. Do not edit. After a change of the schema or of \`auth.roles\`, write it again:
// ${COMMAND}
import type { SchemaShape } from '@tinycld/core/server/internal/automation/parts'

export const CORE_SHAPE: SchemaShape = ${JSON.stringify(shape, null, 4)}
`

// The name is the message: Vitest prints it above the lines that differ
test(`core-shape.ts has the schema of now. To write it again: ${COMMAND}`, async () => {
    await expect(text(shapeOfCore())).toMatchFileSnapshot(
        join(import.meta.dirname, 'core-shape.ts')
    )
})
