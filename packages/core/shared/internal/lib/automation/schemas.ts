import { ALL_OPS, NO_VALUE_OPS } from '@tinycld/core/shared/internal/lib/automation/helpers'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import type {
    AutomationDefinitions,
    ConditionOp,
    ParamDef,
} from '@tinycld/core/shared/lib/automation/types'

const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const PKG_RE = /^[a-z0-9-]+$/
const REF_RE = /^[a-z0-9-]+:[a-z0-9-]+$/

// The job of an event asks all the conditions of a rule on the full text of a field, which can be a long mail. The
// server stops a job that takes too long, and then no other rule runs for the event. The refusal of a save shows the
// text of a limit to the person.
const MAX_GROUPS = 20
/** In all the groups together. */
const MAX_CONDITIONS = 100
const MAX_VALUE = 200

const conditionText = z.string().max(MAX_VALUE, `Use ${MAX_VALUE} characters or fewer.`)

export const conditionSchema = z
    .object({
        field: z.string().min(1),
        op: z.enum(ALL_OPS as [ConditionOp, ...ConditionOp[]]),
        value: z.union([conditionText, z.number(), z.boolean()]).optional(),
    })
    .superRefine((c, ctx) => {
        if (!NO_VALUE_OPS.has(c.op) && c.value === undefined) {
            const message = `operator '${c.op}' requires a value`
            ctx.addIssue({ code: 'custom', message, path: ['value'] })
        }
        if (NO_VALUE_OPS.has(c.op) && c.value !== undefined) {
            const message = `operator '${c.op}' takes no value`
            ctx.addIssue({ code: 'custom', message, path: ['value'] })
        }
    })

export const conditionGroupSchema = z.object({
    match: z.enum(['all', 'any']),
    conditions: z.array(conditionSchema).min(1),
})

// One level of grouping by construction: groups contain conditions, never
// other groups (spec: condition AST).
export const conditionsAstSchema = z
    .object({
        match: z.enum(['all', 'any']),
        groups: z.array(conditionGroupSchema).max(MAX_GROUPS, `Use ${MAX_GROUPS} groups or fewer.`),
    })
    .superRefine(({ groups }, ctx) => {
        const count = groups.reduce((sum, { conditions }) => sum + conditions.length, 0)
        if (count <= MAX_CONDITIONS) return
        ctx.addIssue({
            code: 'too_big',
            origin: 'array',
            maximum: MAX_CONDITIONS,
            inclusive: true,
            input: groups,
            path: ['groups'],
            message: `Use ${MAX_CONDITIONS} conditions or fewer.`,
        })
    })

/** `TriggerConfig` of a stored rule. */
export const triggerConfigSchema = z.object({
    cron: z.string().optional(),
    form: z.string().optional(),
})

/** The builder gives a new action an id of 26 characters. */
const MAX_UID = 64

type ActionParams = Record<string, string | number | boolean>

const isParam = (value: unknown) =>
    typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)

// One check for all params. A `z.record` of a `z.union` makes some objects for each value: with 1,200 params, that took
// more than half of the time of the parse, and the hook of a save has little time
const actionParams = z.custom<ActionParams>().superRefine((params: unknown, ctx) => {
    if (typeof params !== 'object' || params === null || Array.isArray(params)) {
        ctx.addIssue({ code: 'custom', message: 'params must be an object' })
        return
    }
    for (const [key, value] of Object.entries(params)) {
        if (isParam(value)) continue
        const message = 'a param must be a text, a number or a boolean'
        ctx.addIssue({ code: 'custom', message, path: [key] })
    }
})

export const ruleActionSchema = z.object({
    /** Names the action in its rule: its secret and its results are stored with it. */
    uid: z.string().min(1).max(MAX_UID, `Use ${MAX_UID} characters or fewer.`),
    ref: z.string().regex(REF_RE, 'action ref must be qualified as <pkg>:<id>'),
    /** The parsed action has the same object, and not a copy. */
    params: actionParams.default({}),
})

export const ruleActionsSchema = z.array(ruleActionSchema).min(1)

function checkId(errors: string[], pkgSlug: string, what: string, id: string, seen: Set<string>) {
    if (!ID_RE.test(id)) {
        errors.push(`${pkgSlug}: ${what} id '${id}' must be kebab-case ([a-z0-9-])`)
    }
    if (seen.has(id)) errors.push(`${pkgSlug}: duplicate ${what} id '${id}'`)
    seen.add(id)
}

/** Per-action param checks; returns the declared keys for the `set` cross-check. */
function checkActionParams(
    errors: string[],
    pkgSlug: string,
    action: { id: string; params?: ParamDef[] }
): Set<string> {
    const paramKeys = new Set<string>()
    for (const p of action.params ?? []) {
        if (paramKeys.has(p.key))
            errors.push(`${pkgSlug}: action '${action.id}' duplicate param '${p.key}'`)
        paramKeys.add(p.key)
        // A param of a field has the relation target of the field. A typed
        // relation param with no target would be a picker over nothing.
        if ('field' in p) continue
        if (p.type === 'relation' && !p.relationTarget) {
            errors.push(
                `${pkgSlug}: action '${action.id}' param '${p.key}' is type 'relation' but declares no relationTarget`
            )
        }
        if (p.type !== 'relation' && p.relationTarget) {
            errors.push(
                `${pkgSlug}: action '${action.id}' param '${p.key}' declares relationTarget but is type '${p.type}'`
            )
        }
        if (p.type !== 'relation' && (p.relationMatch || p.relationCreate)) {
            errors.push(
                `${pkgSlug}: action '${action.id}' param '${p.key}' declares relationMatch or relationCreate but is type '${p.type}'`
            )
        }
        if (p.relationCreate && !p.relationCreate.nameField) {
            errors.push(
                `${pkgSlug}: action '${action.id}' param '${p.key}' relationCreate needs a nameField`
            )
        }
    }
    return paramKeys
}

function checkExtraFields(
    errors: string[],
    pkgSlug: string,
    triggerId: string,
    extraFields: { key: string }[] = []
) {
    for (const x of extraFields) {
        if (!/^[a-z][a-z0-9_]*$/.test(x.key)) {
            errors.push(
                `${pkgSlug}: trigger '${triggerId}' extra field '${x.key}' must be snake_case`
            )
        }
    }
}

/**
 * The problems in the form of a package's definitions. It does not know the
 * schema: the registry of the server checks the collections and the fields.
 */
export function validateDefinitions(
    pkgSlug: string,
    defs: AutomationDefinitions,
    opts: { allowSynthetic?: boolean } = {}
): string[] {
    const errors: string[] = []
    // A ref is `<pkg>:<id>`, and another form of the name gives refs that no rule can hold
    if (!PKG_RE.test(pkgSlug)) errors.push(`'${pkgSlug}' is no package name ([a-z0-9-])`)
    const triggerIds = new Set<string>()
    for (const t of defs.triggers ?? []) {
        checkId(errors, pkgSlug, 'trigger', t.id, triggerIds)
        if ('synthetic' in t) {
            if (!opts.allowSynthetic) {
                errors.push(
                    `${pkgSlug}: trigger '${t.id}' is synthetic — only core may declare synthetic triggers`
                )
            }
        } else {
            if (!t.collection) {
                errors.push(`${pkgSlug}: trigger '${t.id}' has no collection`)
            }
            if (t.watch && t.on !== 'update') {
                errors.push(
                    `${pkgSlug}: trigger '${t.id}' declares watch but is not an update trigger`
                )
            }
            if (t.fields && t.fields.length === 0) {
                errors.push(
                    `${pkgSlug}: trigger '${t.id}' has an empty fields list — omit fields to expose all columns`
                )
            }
            checkExtraFields(errors, pkgSlug, t.id, t.extraFields)
        }
    }
    const actionIds = new Set<string>()
    for (const a of defs.actions ?? []) {
        checkId(errors, pkgSlug, 'action', a.id, actionIds)
        const paramKeys = checkActionParams(errors, pkgSlug, a)
        if (a.kind === 'record-op') {
            if (!a.collection)
                errors.push(`${pkgSlug}: record-op action '${a.id}' has no collection`)
            if (a.op.type !== 'delete') {
                for (const v of Object.values(a.op.set)) {
                    if (
                        typeof v === 'object' &&
                        v !== null &&
                        'param' in v &&
                        !paramKeys.has(v.param)
                    ) {
                        errors.push(
                            `${pkgSlug}: action '${a.id}' set references undeclared param '${v.param}'`
                        )
                    }
                }
            }
        }
    }
    return errors
}
