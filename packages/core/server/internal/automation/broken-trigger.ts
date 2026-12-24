// The job for events of which the functions of a package could not say if they are for a rule, or for whom. No rule has
// the fault. A broken package fails for each event, so the history gets few rows of it, and the administrators hear of
// it.

import type { Db } from 'ferrobase:server'
import { findTrigger } from '@tinycld/core/server/internal/automation/entries'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import {
    accessOf,
    ownersOf,
    recordAtEvent,
    type Subject,
} from '@tinycld/core/server/internal/automation/evaluate-rule'
import {
    createFailedRun,
    failedSubject,
} from '@tinycld/core/server/internal/automation/failed-event'
import { PACKAGE_TIME } from '@tinycld/core/server/internal/automation/limits'
import {
    type DispatchPayload,
    type EngineServer,
    type EventChange,
    eventsOf,
} from '@tinycld/core/server/internal/automation/on-changes'
import { groupsAfter, groupsOf } from '@tinycld/core/server/internal/automation/rule-groups'
import { JOB_TIME, type Rule } from '@tinycld/core/server/internal/automation/runs'
import { withinTime } from '@tinycld/core/server/internal/time-limit'

export const BROKEN_TRIGGER_JOB = 'automation-broken-trigger'
export const BROKEN_TRIGGER_ATTEMPTS = 5
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const NOT_KNOWN = 'The server could not find out if this event is for this rule.'

export interface BrokenTriggerPayload
    extends Pick<DispatchPayload, 'triggerRef' | 'changes' | 'facts' | 'sourceRule'> {
    firedAt: number
}

/** At most one time each day for a trigger. */
async function tellAdministrators(
    { ref, entry, trigger }: Subject['trigger'],
    db: Db,
    server: EngineServer
) {
    const tell = async () => {
        const mark = `automation.broken-trigger:${ref}`
        if (!(await server.kv.set(mark, true, { ifAbsent: true, ttl: DAY }))) return
        await server.notify.notifyAdministrators({
            type: 'automation_disabled',
            title: 'Some rules do not run',
            body: `The app “${entry.pkg}” has a problem with the trigger “${trigger.label}”. The rules with this trigger did not run for some events.`,
        })
    }
    await db.transaction(tell, { key: 'tell-the-administrators' })
}

/** It is safe to run again. `attempt` is 1 for the first time that it runs. */
export async function writeBrokenTrigger(
    payload: BrokenTriggerPayload,
    attempt: number,
    db: Db,
    server: EngineServer
) {
    const end = Date.now() + JOB_TIME
    const isLast = attempt >= BROKEN_TRIGGER_ATTEMPTS
    const { kv, log } = server
    const { triggerRef, sourceRule, firedAt } = payload
    const changes = eventsOf(payload)
    const ids = { trigger: triggerRef, records: changes.map(({ id }) => id) }
    const trigger = findTrigger(triggerRef)
    if (trigger === undefined) {
        log.warn('automation.dispatch', 'the trigger of a failed event is gone', ids)
        return
    }
    let failure: { error: unknown } | undefined
    /** The rules that have their row, and those that need it from the next attempt. */
    const done = new Set<string>()
    const open = new Set<string>()

    const write = async (rule: Rule, change: EventChange, owners: ReadonlySet<string>) => {
        const mark = `automation.broken-trigger-row:${rule.id}`
        if ((await kv.get(mark)) !== null) {
            done.add(rule.id)
            return
        }
        const subject = failedSubject(trigger, change, owners)
        // Also a run with an error tells the owner about the record
        if ((await accessOf(rule, subject, db)) === null) return
        await db.transaction(
            async tx => {
                if (!(await kv.set(mark, true, { ifAbsent: true, ttl: HOUR }))) return
                await createFailedRun(tx, rule.id, change, firedAt, NOT_KNOWN)
            },
            { key: `broken-trigger-of-${rule.id}` }
        )
        done.add(rule.id)
    }
    const writeAll = async (
        rules: readonly Rule[],
        change: EventChange,
        owners: ReadonlySet<string>
    ) => {
        for (const rule of rules) {
            if (done.has(rule.id) || open.has(rule.id)) continue
            open.add(rule.id)
            if (Date.now() >= end) continue
            try {
                await write(rule, change, owners)
                open.delete(rule.id)
            } catch (error) {
                failure ??= { error }
            }
        }
    }

    try {
        await tellAdministrators(trigger, db, server)
    } catch (error) {
        failure = { error }
    }
    const found = await db.find('core/rules', {
        where: { _and: [{ trigger_ref: { _eq: triggerRef } }, { enabled: { _eq: true } }] },
    })
    const groups = groupsOf(found.filter(({ id }) => id !== sourceRule))
    // These first: they need no function of the package, which can end the job
    for (const change of changes) {
        const ofOrg = groupsAfter(groups, change.after).filter(({ place }) => place.scope === 'org')
        await writeAll(
            ofOrg.flatMap(({ rules }) => rules),
            change,
            new Set()
        )
    }
    for (const change of changes) {
        const personal = groupsAfter(groups, change.after).flatMap(({ place, rules }) =>
            place.scope === 'personal' ? rules : []
        )
        if (personal.every(({ id }) => done.has(id))) continue
        try {
            // The function can be what ended the attempts before this one
            if (isLast) throw new Error('the function did not end')
            const record = await recordAtEvent(trigger.entry, change)
            if (record === null) continue
            const { db: ofPackage } = trigger.entry.parts.server
            const owners = await withinTime(PACKAGE_TIME, () =>
                ownersOf(trigger, record, ofPackage)
            )
            await writeAll(
                personal.filter(({ owner }) => owners.has(owner)),
                change,
                owners
            )
        } catch (error) {
            // Nobody knows who may hear of the event. The other events do not ask: the function can fail for each one
            log.error('automation.dispatch', 'the errors of some personal rules are missing', {
                ...ids,
                personalRules: personal.length,
                ...kindOfError(error),
            })
            break
        }
    }
    if (open.size === 0 && failure === undefined) return
    if (isLast) {
        // No attempt comes after this one, so this line is all that says it
        log.error('automation.dispatch', 'the error of some rules is not in their history', {
            ...ids,
            ruleIds: [...open],
            ...(failure && kindOfError(failure.error)),
        })
    }
    throw failure?.error ?? new Error('the job has no more time')
}
