// What the server does when a rule is saved. The rules of the schema and `required` run before these hooks, and never
// after them, so what a hook sets here is not checked again.

import {
    type Caller,
    type HookAuthority,
    type HookOrigin,
    hooks,
    reject,
    type Tx,
} from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { ruleChecks } from '@tinycld/core/server/internal/automation/entries'
import { RULES_OF_PERSON } from '@tinycld/core/server/internal/automation/limits'
import { ruleActor } from '@tinycld/core/server/internal/automation/owner'
import {
    checkAction,
    checkConditions,
    checkOwners,
    checkTrigger,
    parsed,
} from '@tinycld/core/server/internal/automation/rule-checks'
import { deleteSecrets, takeSecrets } from '@tinycld/core/server/internal/automation/secrets'
import type {
    ConditionsAst,
    RuleActionItem,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { CORE_PKG_SLUG } from '@tinycld/core/shared/internal/lib/automation/core-defs'
import { nextRun, parseCron } from '@tinycld/core/shared/internal/lib/automation/cron'
import { qualifyRef } from '@tinycld/core/shared/internal/lib/automation/helpers'
import {
    checkedSize,
    LARGEST_SIZE,
    sizeOfRule,
} from '@tinycld/core/shared/internal/lib/automation/rule-size'
import {
    conditionsAstSchema,
    ruleActionsSchema,
    triggerConfigSchema,
} from '@tinycld/core/shared/internal/lib/automation/schemas'
import type { TriggerConfig } from '@tinycld/core/shared/lib/automation/types'

const SCHEDULE = qualifyRef(CORE_PKG_SLUG, 'schedule')
const NO_CONDITIONS: ConditionsAst = { match: 'all', groups: [] }
/** With the actions, what a rule does. Who changes it in a rule of the organization answers for it. */
const WHAT_IT_DOES = ['trigger_ref', 'trigger_config', 'conditions', 'stop_processing'] as const

interface Rule {
    readonly id: string
    name: string
    scope: string
    owner: string
    trigger_ref: string
    trigger_config?: unknown
    conditions?: unknown
    actions?: unknown
    enabled?: boolean | null
    stop_processing?: boolean | null
    failed_runs?: number | null
    next_run_at?: number | null
    enabled_at?: number | null
    size?: number | null
}

// One form for "none", so that a write of the other form is no change
const configOf = (rule: Rule) => rule.trigger_config ?? {}
const conditionsOf = (rule: Rule) => rule.conditions ?? NO_CONDITIONS

function actionsByUid(rule: Rule | null) {
    const actions = (Array.isArray(rule?.actions) ? rule.actions : []) as RuleActionItem[]
    return new Map(actions.map(action => [action.uid, action]))
}

/** Refuses a rule that is over a limit, and gives the size of each other one. */
function checkSize(rule: Rule, options?: { isRough: boolean }): number {
    const checked = checkedSize(rule, options)
    if ('problem' in checked) throw reject('too_large', checked.problem, { field: 'actions' })
    return checked.size
}

/** Whether a save gave the rule this size. Null is a size that nobody knows. */
const isSavedSize = (size: Rule['size']) => typeof size === 'number' && size <= LARGEST_SIZE

/**
 * Checks the parts that changed, and puts each in its stored form. A part that did not change is not checked, so that
 * a rule of a package that is not installed any more can still be renamed or turned off.
 *
 * It gives whether the actions changed. A comparison of many actions takes time, so the other steps of the save use this
 * answer. It is about the stored form: a client can send an action with no `params`, or with a key that no schema has,
 * and that is no change. `hasNewSize` is true when the size of the rule can be another one.
 */
function checkParts(record: Rule, old: Rule | null) {
    const goesOn = record.enabled && !old?.enabled
    // Only a write past the server makes such a rule, and no job runs it. Before each comparison, because these take the
    // time of the hook. This save can make the rule smaller too, so the new values decide
    if (goesOn && old && !isSavedSize(old.size)) checkSize(record)

    const isNewTrigger = !old || record.trigger_ref !== old.trigger_ref
    let config = configOf(record)
    let conditions = conditionsOf(record)
    // Another trigger has another config and other fields
    const hasNewConfig = isNewTrigger || !isSame(config, configOf(old))
    const hasNewConditions = isNewTrigger || !isSame(conditions, conditionsOf(old))
    const areActionsSame = old !== null && isSame(record.actions, old.actions)
    const hasNewSize =
        hasNewConfig || hasNewConditions || !areActionsSame || record.name !== old?.name
    // First, because the time of all that follows goes with the size. `save` checks the form that it stores in full
    if (hasNewSize) checkSize(record, { isRough: true })

    if (hasNewConfig) {
        const triggerConfig = parsed(triggerConfigSchema, config, 'trigger_config')
        checkTrigger(record.trigger_ref, triggerConfig)
        config = triggerConfig
    }
    record.trigger_config = config

    if (record.scope === 'personal' && (isNewTrigger || goesOn)) checkOwners(record.trigger_ref)

    if (hasNewConditions) {
        const ast = parsed(conditionsAstSchema, conditions, 'conditions')
        checkConditions(record.trigger_ref, ast)
        conditions = ast.groups.length === 0 ? NO_CONDITIONS : ast
    }
    record.conditions = conditions

    if (areActionsSame) return { hasNewActions: false, hasNewSize }
    const actions = parsed(ruleActionsSchema, record.actions, 'actions')
    const before = actionsByUid(old)
    const uids = new Set<string>()
    for (const [index, action] of actions.entries()) {
        if (uids.has(action.uid)) {
            throw reject('duplicate_uid', 'Two actions have the same id.', {
                field: `actions.${index}.uid`,
            })
        }
        uids.add(action.uid)
        const stored = before.get(action.uid)
        if (!isSame(action, stored)) checkAction(action, stored, `actions.${index}`)
    }
    record.actions = actions
    return { hasNewActions: !old || !isSame(actions, old.actions), hasNewSize }
}

/**
 * The owner of a rule of the organization after a user saves it. It is the one place that decides it.
 *
 * Who changes what the rule does becomes its owner. An admin who saves one whose owner may not run it any more also
 * does, with each change.
 */
async function ownerOfOrgRule(
    { record, db }: Save,
    old: Rule,
    user: Caller,
    hasNewActions: boolean
): Promise<string> {
    const now = { ...old, trigger_config: configOf(old), conditions: conditionsOf(old) }
    const isChanged =
        hasNewActions || WHAT_IT_DOES.some(field => !isSame(record[field], now[field]))
    const mayTakeOver = async () =>
        'id' in (await ruleActor(db, { scope: 'org', owner: user.id })) &&
        'refused' in (await ruleActor(db, { scope: 'org', owner: old.owner }))
    return isChanged || (await mayTakeOver()) ? user.id : old.owner
}

/**
 * The stored actions whose secret stays when a user sends the mark in its place, by `uid`. It is the one place that
 * decides it. They all keep it, also when the save gives the rule another owner. With an action left out, the user must
 * enter its secret again.
 */
const actionsWithKeptSecret = (old: Rule | null) => actionsByUid(old)

function nextTime({ enabled, trigger_ref, trigger_config }: Rule) {
    if (!enabled || trigger_ref !== SCHEDULE) return null
    const cron = parseCron((trigger_config as TriggerConfig).cron ?? '')
    return cron === null ? null : nextRun(cron, Date.now())
}

/**
 * Whether the rule starts to work with this write, so that what came before is not for it. A change of the conditions or
 * the actions is not such a write: a person who corrects a rule would lose the events that wait, with no word.
 */
function isNewStart(record: Rule, old: Rule | null) {
    if (!record.enabled) return false
    return (
        !old?.enabled ||
        record.trigger_ref !== old.trigger_ref ||
        !isSame(configOf(record), configOf(old))
    )
}

/** The fields that only server code sets. */
function setState(record: Rule, old: Rule | null, isOfUser: boolean) {
    if (isOfUser) {
        record.failed_runs = old ? old.failed_runs : 0
        record.next_run_at = old ? old.next_run_at : null
        record.enabled_at = old ? old.enabled_at : null
    }
    // Server code that gives a time keeps it
    const hasNoNewTime = (record.enabled_at ?? null) === (old?.enabled_at ?? null)
    if (hasNoNewTime && isNewStart(record, old)) record.enabled_at = Date.now()
    if (old && !old.enabled && record.enabled && record.failed_runs === old.failed_runs) {
        record.failed_runs = 0
    }
    // Only for these: a new time on a rename would skip a run that is due
    const isNewSchedule =
        !old ||
        record.trigger_ref !== old.trigger_ref ||
        record.enabled !== old.enabled ||
        (record.trigger_config as TriggerConfig).cron !== (configOf(old) as TriggerConfig).cron
    // Server code that gives a time keeps it
    if (isNewSchedule && (record.next_run_at ?? null) === (old?.next_run_at ?? null)) {
        record.next_run_at = nextTime(record)
    }
}

interface Save {
    record: Rule
    old: Rule | null
    /** Who caused the write, also one with full authority. */
    user: Caller | null
    authority: HookAuthority
    origin: HookOrigin
    db: Tx
}

/**
 * Refuses a new owner in a write that no user made. Only `offboardRules` gives one, and only for a rule of the
 * organization, to a person who may run it.
 *
 * A write of `hooks.offboard` has no user, full authority and the origin `hook`. The own write of a job, an `after` hook
 * or a seed has the origin `server`. One other write looks the same as an offboard: that of a `before` or `beforeCommit`
 * hook in a write with no user. It is server code, which can also make a new rule for each person.
 */
async function checkNewOwner({ record, authority, origin, db }: Save) {
    const isOfHook = authority === 'full' && origin === 'hook'
    if (isOfHook && record.scope === 'org') {
        if ('id' in (await ruleActor(db, { scope: 'org', owner: record.owner }))) return
    }
    throw reject('rule_owner_fixed', 'This rule cannot go to another person.', { field: 'owner' })
}

async function save(given: Save) {
    const { record, old, user, authority, db } = given
    const { hasNewActions, hasNewSize } = checkParts(record, old)
    // Before the secrets are taken out: a new secret is a change of what the rule does. The owner answers for the rule,
    // so the person counts here and not the authority
    if (user !== null && old !== null) {
        // A rule acts with the rights of its owner, so nobody gives one away
        const isOfOrg = old.scope === 'org'
        record.owner = isOfOrg ? await ownerOfOrgRule(given, old, user, hasNewActions) : old.owner
    } else if (old !== null && record.owner !== old.owner) {
        await checkNewOwner(given)
    }
    setState(record, old, authority === 'user')
    if (hasNewActions) {
        // `checkParts` gave the actions their stored form
        const actions = record.actions as RuleActionItem[]
        await takeSecrets(db, record.id, actions, actionsWithKeptSecret(old))
    }
    // The stored form can be larger than what came in: it has the `params` that a client left out, and `SAVED_SECRET` in
    // place of a short secret. Without this check, the next save of the same rule would be refused.
    // After the secrets are out, because each reader of the rule sees the size. Always set, so a client cannot give one.
    // So a `before` hook of a package on `core/rules`, which can run after this one, must not change the name, the config,
    // the conditions or the actions: the size would be wrong, and nothing checks it
    record.size = hasNewSize ? checkSize(record) : (old?.size ?? sizeOfRule(record))
}

hooks.before('core/rules', 'create', async ({ record, user, authority, origin, db }) => {
    await save({ record, old: null, user, authority, origin, db })
})

hooks.before('core/rules', 'update', async ({ record, old, user, authority, origin, db }) => {
    // The read rule of a run looks at the scope that its rule has now, so a change of the scope would give the old
    // runs to other readers
    if (record.scope !== old.scope) {
        throw reject('rule_scope_fixed', 'A rule stays personal or for the organization.', {
            field: 'scope',
        })
    }
    await save({ record, old, user, authority, origin, db })
})

// `beforeCommit` has no change for a rule that one transaction creates and deletes
hooks.before('core/rules', 'delete', async ({ record, db }) => {
    await deleteSecrets(db, record.id)
})

/** Whether the write gives a person one more rule that is on for its trigger. */
function isOneMore(record: Rule, old: Rule | null) {
    if (record.scope !== 'personal' || !record.enabled) return false
    return !old?.enabled || record.trigger_ref !== old.trigger_ref
}

/**
 * Refuses more than `RULES_OF_PERSON`, also for server code: the job of an event needs this limit. Call it in
 * `beforeCommit`. The server has one writer, which holds this transaction from its first write to its commit, so no other
 * write can come between the count and the commit. The count has all the changes of this write.
 */
async function checkNumbers(rules: readonly Rule[], db: Tx) {
    const groups = new Map(
        rules.map(({ owner, trigger_ref }) => [`${owner} ${trigger_ref}`, { owner, trigger_ref }])
    )
    for (const { owner, trigger_ref } of groups.values()) {
        const [found] = await db.aggregate('core/rules', {
            where: {
                scope: { _eq: 'personal' },
                owner: { _eq: owner },
                trigger_ref: { _eq: trigger_ref },
                enabled: { _eq: true },
            },
            measures: [{ fn: 'count', as: 'count' }],
        })
        if (Number(found?.values.count) > RULES_OF_PERSON.count) {
            throw reject('too_many_rules', RULES_OF_PERSON.reached, { field: 'trigger_ref' })
        }
    }
}

// Here, and not in a `before` hook: it has the final row, and also a rule that goes with its owner, which no `before`
// hook sees
hooks.beforeCommit('core/rules', async ({ changes, user, db }) => {
    const added = changes.flatMap(({ record, old }) =>
        record !== null && isOneMore(record, old) ? [record] : []
    )
    await checkNumbers(added, db)
    for (const { id, record } of changes) {
        if (record === null) await deleteSecrets(db, id)
        // Not for a rule that is off: else a rule that no longer passes could not be turned off
        else if (user !== null && record.enabled) {
            for (const check of ruleChecks()) await check(record, db)
        }
    }
})
