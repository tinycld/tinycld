// What must be true before the builder saves. The server checks the same and more. Most of it depends on the catalog, so
// the schema is made for one catalog. The path of each issue is the path of the value in the draft.

import {
    type DraftCondition,
    type DraftConditions,
    isCompatible,
} from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import {
    isSameDraft,
    plainConditions,
    type RuleDraft,
    rowOfDraft,
    textOf,
} from '@tinycld/core/client/internal/lib/automation/draft'
import { FORM_SUBMITTED_TRIGGER } from '@tinycld/core/client/lib/automation/form-trigger'
import {
    type CatalogAction,
    type CatalogField,
    type CatalogParam,
    type CatalogResponse,
    type CatalogTrigger,
    type RuleActionItem,
    SECRET_MAX,
    TRIGGER_ORG_ONLY,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { CORE_PKG_SLUG } from '@tinycld/core/shared/internal/lib/automation/core-defs'
import { parseCron } from '@tinycld/core/shared/internal/lib/automation/cron'
import { dateOf, numberOf } from '@tinycld/core/shared/internal/lib/automation/evaluate'
import {
    NO_VALUE_OPS,
    OPERATORS_BY_TYPE,
    qualifyRef,
} from '@tinycld/core/shared/internal/lib/automation/helpers'
import {
    emailAddress,
    pageLink,
    webhookAddress,
} from '@tinycld/core/shared/internal/lib/automation/outgoing'
import { problemOfSize } from '@tinycld/core/shared/internal/lib/automation/rule-size'
import { conditionsAstSchema } from '@tinycld/core/shared/internal/lib/automation/schemas'
import { hasPlaceholder } from '@tinycld/core/shared/internal/lib/automation/template'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import type { ConditionOp } from '@tinycld/core/shared/lib/automation/types'

interface Issue {
    message: string
    path: (string | number)[]
}

/** The actions of core that send something: where to is checked before the first run. */
const ADDRESSES: Readonly<Record<string, (value: string) => string | undefined>> = {
    // The address of a placeholder is known only at a run
    [`${qualifyRef(CORE_PKG_SLUG, 'send-email')} to`]: value =>
        hasPlaceholder(value) || emailAddress.safeParse(value).success
            ? undefined
            : 'Enter one email address.',
    [`${qualifyRef(CORE_PKG_SLUG, 'post-webhook')} url`]: value => problemOf(webhookAddress, value),
    [`${qualifyRef(CORE_PKG_SLUG, 'notify')} url`]: value => problemOf(pageLink, value),
}

const problemOf = (schema: z.ZodType, value: string) =>
    schema.safeParse(value).error?.issues[0]?.message

const isBlank = (value: unknown) => value === undefined || String(value).trim() === ''

/** What is wrong with the value of a condition, or undefined. */
function problemOfValue({ type }: CatalogField, { op, value }: DraftCondition) {
    switch (op as ConditionOp) {
        case 'eq':
        case 'neq':
        case 'gt':
        case 'lt':
        case 'within_last_days':
            return numberOf(value) === null ? 'enter a number.' : undefined
        case 'before':
        case 'after':
            return dateOf(value) === null ? 'enter a date as YYYY-MM-DD.' : undefined
        // An empty text is the test for an empty field
        case 'equals':
            return undefined
        default:
            if (NO_VALUE_OPS.has(op as ConditionOp) || (value !== undefined && value !== '')) return
            return type === 'text' ? 'enter a value.' : 'choose a value.'
    }
}

function issueOfCondition(
    condition: DraftCondition,
    fields: ReadonlyMap<string, CatalogField>,
    at: Issue['path']
): Issue | undefined {
    if (condition.field === '') return { message: 'Choose a field.', path: [...at, 'field'] }
    const field = fields.get(condition.field)
    if (field === undefined) {
        const message = `The trigger has no field “${condition.field}”.`
        return { message, path: [...at, 'field'] }
    }
    if (!OPERATORS_BY_TYPE[field.type]?.includes(condition.op as ConditionOp)) {
        return { message: `${field.label}: choose a test.`, path: [...at, 'op'] }
    }
    const problem = problemOfValue(field, condition)
    if (problem === undefined) return
    return { message: `${field.label}: ${problem}`, path: [...at, 'value'] }
}

function issuesOfConditions(ast: DraftConditions, trigger: CatalogTrigger): Issue[] {
    if (ast.groups.length === 0) return []
    if (trigger.synthetic !== undefined) {
        return [{ message: 'This trigger can have no conditions.', path: ['conditions'] }]
    }
    // The limits, whose texts are for the user. The other issues of this schema have texts for a developer
    const limits = conditionsAstSchema.safeParse(plainConditions(ast)).error?.issues ?? []
    const tooBig = limits
        .filter(({ code }) => code === 'too_big')
        .map(({ message, path }) => ({
            message,
            // On the conditions as a whole: a place for all groups is not on the screen
            path: path.length === 1 ? ['conditions'] : ['conditions', ...path.map(toKey)],
        }))
    const fields = new Map(trigger.fields.map(field => [field.key, field]))
    const ofRows = ast.groups.flatMap(({ conditions }, group) =>
        conditions.flatMap((condition, index) => {
            const at = ['conditions', 'groups', group, 'conditions', index]
            return issueOfCondition(condition, fields, at) ?? []
        })
    )
    return [...tooBig, ...ofRows]
}

const toKey = (key: PropertyKey) => (typeof key === 'number' ? key : String(key))

function issuesOfTrigger(draft: RuleDraft, trigger: CatalogTrigger): Issue[] {
    const { cron, form } = draft.triggerConfig
    const issues: Issue[] = []
    if (trigger.orgOnly && draft.scope === 'personal') {
        issues.push({ message: TRIGGER_ORG_ONLY, path: ['trigger'] })
    }
    if (trigger.synthetic === 'schedule' && parseCron((cron ?? '').trim()) === null) {
        issues.push({ message: 'Enter a valid schedule', path: ['triggerConfig', 'cron'] })
    }
    if (trigger.ref === FORM_SUBMITTED_TRIGGER && !form) {
        issues.push({ message: 'Choose a web form.', path: ['triggerConfig', 'form'] })
    }
    return issues
}

/** What is wrong with the value of a param, or undefined. */
function problemOfParam(
    ref: string,
    { key, label, field, required, secret }: CatalogParam,
    value: unknown
) {
    if (isBlank(value)) {
        return required || field.type === 'relation' ? `${label} is required` : undefined
    }
    const text = String(value)
    if (secret && text.length > SECRET_MAX) {
        return `${label}: use ${SECRET_MAX} characters or fewer.`
    }
    const address = ADDRESSES[`${ref} ${key}`]?.(text)
    if (address !== undefined) return address
    if (hasPlaceholder(text)) return
    switch (field.type) {
        case 'number':
            return numberOf(value) === null ? `${label}: enter a number.` : undefined
        case 'date':
            return dateOf(value) === null ? `${label}: enter a date as YYYY-MM-DD.` : undefined
        case 'boolean':
            return ['true', 'false'].includes(text) ? undefined : `${label}: choose yes or no.`
        case 'select':
            return field.options?.includes(text) === false ? `${label}: choose a value.` : undefined
    }
}

function problemOfAction(action: CatalogAction | undefined, trigger: CatalogTrigger | undefined) {
    if (action === undefined) return 'This action is not available. Remove it.'
    if (!action.available) return `The action “${action.label}” is not available.`
    if (trigger !== undefined && !isCompatible(action, trigger)) {
        return `The action “${action.label}” does not work with this trigger.`
    }
}

function issuesOfAction(
    { ref, params }: RuleActionItem,
    index: number,
    { actions }: CatalogResponse,
    trigger: CatalogTrigger | undefined
): Issue[] {
    const action = actions.find(item => item.ref === ref)
    // On the action and not on its `ref`: React Hook Form keeps an element under this key of an error, so
    // `FormErrorSummary` does not read it. It comes before the params, which then go below it.
    const problem = problemOfAction(action, trigger)
    const issues: Issue[] = problem ? [{ message: problem, path: ['actions', index] }] : []
    for (const param of action?.params ?? []) {
        const message = problemOfParam(ref, param, params[param.key])
        if (message) issues.push({ message, path: ['actions', index, 'params', param.key] })
    }
    return issues
}

const isSame = (a: unknown, b: unknown) => textOf(a) === textOf(b)

/**
 * As the server does it, a part that did not change since `stored` is not checked: a rule of a package that is not
 * installed any more can then still get another name.
 */
function catalogIssues(draft: RuleDraft, catalog: CatalogResponse, stored?: RuleDraft): Issue[] {
    const { trigger: ref, triggerConfig, conditions, actions } = draft
    const trigger = catalog.triggers.find(item => item.ref === ref)
    const isSameTrigger = stored?.trigger === ref
    const issues: Issue[] = []
    if (ref !== '' && !(isSameTrigger && isSame(triggerConfig, stored.triggerConfig))) {
        if (trigger) issues.push(...issuesOfTrigger(draft, trigger))
        else issues.push({ message: 'This trigger is not available.', path: ['trigger'] })
    }
    const isSameConditions =
        isSameTrigger && isSame(plainConditions(conditions), plainConditions(stored.conditions))
    if (trigger && !isSameConditions) issues.push(...issuesOfConditions(conditions, trigger))
    for (const [index, action] of actions.entries()) {
        const before = stored?.actions.find(({ uid }) => uid === action.uid)
        if (before && isSame(action, before)) continue
        issues.push(...issuesOfAction(action, index, catalog, trigger))
    }
    return issues
}

/** `stored` is the rule as the builder opened it. Without it, the rule is new. */
export function ruleDraftSchemaFor(
    catalog: CatalogResponse,
    stored?: RuleDraft
): z.ZodType<RuleDraft, RuleDraft> {
    return z
        .object({
            name: z.string().trim().min(1, 'Name is required'),
            scope: z.enum(['personal', 'org']),
            trigger: z.string().min(1, 'Trigger is required'),
            triggerConfig: z.custom<RuleDraft['triggerConfig']>(),
            conditions: z.custom<DraftConditions>(),
            actions: z.array(z.custom<RuleActionItem>()).min(1, 'At least one action is required'),
            stopProcessing: z.boolean(),
        })
        .superRefine((draft, ctx) => {
            // First, because the issues of one action go below it. A stored rule above the limits can still be opened
            const isStored = stored !== undefined && isSameDraft(draft, stored)
            const problem = isStored ? null : problemOfSize(rowOfDraft(draft))
            if (problem !== null) {
                ctx.addIssue({ code: 'custom', message: problem, path: ['actions'] })
            }
            for (const issue of catalogIssues(draft, catalog, stored)) {
                ctx.addIssue({ code: 'custom', ...issue })
            }
        })
}
