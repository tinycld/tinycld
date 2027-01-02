import type { Address, RpcContext, Tx } from 'ferrobase:server'
import {
    entryProblems,
    type OfCore,
    ownerFieldOf,
    ownValue,
    partsProblems,
} from '@tinycld/core/server/internal/automation/checks'
import type { ChangeContext } from '@tinycld/core/server/internal/automation/on-changes'
import type {
    AutomationParts,
    CoreTriggerParts,
    Row,
} from '@tinycld/core/server/internal/automation/parts'
import type { CoreSend } from '@tinycld/core/server/internal/automation/run-action'
import type {
    DryRunRequest,
    DryRunResponse,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { CORE_PKG_SLUG } from '@tinycld/core/shared/internal/lib/automation/core-defs'
import { parseRefSafe, qualifyRef } from '@tinycld/core/shared/internal/lib/automation/helpers'
import type {
    AutomationDefinitions,
    RecordTriggerDef,
    TriggerDef,
} from '@tinycld/core/shared/lib/automation/types'

export interface Entry {
    pkg: string
    definitions: AutomationDefinitions
    parts: AutomationParts
    /** By trigger id: those of `parts`, and those that `provideTriggerParts` gave later in the load. */
    triggerParts: Map<string, CoreTriggerParts>
    /** The triggers that no rule can use before `provideTriggerParts` gives their parts. */
    waiting: ReadonlySet<string>
    /** By action id: the actions of core that send a message. A package has none. */
    sends: Readonly<Record<string, CoreSend>>
}

// Each start of the server code makes the same list, so it is no state that one call leaves for the next
const entries = new Map<string, Entry>()
let isLoaded = false

/** Ferrobase refuses a hook after the load. This also refuses an entry with no hook, which would come and go. */
function checkLoading(what: string) {
    if (isLoaded) throw new Error(`${what}: give the parts while the server code loads`)
}

// The sign-in system makes a user with no `before` and no `beforeCommit` hook, so an event on `users` comes from an
// `after` hook, which `engine.ts` binds. The commit stores the run, and a run that fails runs again, but after 5
// attempts it is given up. The rule then does not run, and the history has no row. Each other collection has the sure hook.
export const COLLECTION_OF_SIGN_IN = 'users'

/** A trigger of a changed record, with the entry that defines it. */
export interface BoundTrigger {
    ref: string
    entry: Entry
    trigger: RecordTriggerDef
}

type StartRules = (triggers: readonly BoundTrigger[], context: ChangeContext) => Promise<void>

let startRules: StartRules | undefined

/** Core gives its engine while it loads. The public registry imports this file, so it cannot import the engine. */
export function provideEngine(start: StartRules): void {
    checkLoading('the engine')
    startRules = start
}

let bindRecords: ((entry: Entry) => void) | undefined

/**
 * As `provideEngine`, for the check of the records that a rule names (`record-checks.ts`). Give it before the entries of
 * core: a unit test of the engine has entries and no check.
 */
export function provideRecordChecks(bind: (entry: Entry) => void): void {
    checkLoading('the check of records')
    bindRecords = bind
}

/** `pkg` is the package whose function the client called: `db` has the access of this package and the rules of the user. */
export type TestConditions = (
    pkg: string,
    request: DryRunRequest,
    context: Pick<RpcContext, 'user' | 'db'>
) => Promise<DryRunResponse>

let testConditions: TestConditions | undefined

/** As `provideEngine`, for the function that tests the conditions of a rule. */
export function provideDryRun(test: TestConditions): void {
    checkLoading('the dry run')
    testConditions = test
}

/** Core cannot read the collection of another package as the caller, so each package has the function. */
function defineDryRun(pkg: string, { rpc }: AutomationParts['server']) {
    rpc.define(
        `${pkg}.automationDryRun`,
        async (request: DryRunRequest, context) => {
            if (testConditions === undefined) throw new Error('automation: core gave no dry run')
            return testConditions(pkg, request, context)
        },
        { scope: 'read' }
    )
}

const recordTriggers = ({ triggers = [] }: AutomationDefinitions) =>
    triggers.filter((trigger): trigger is RecordTriggerDef => !('synthetic' in trigger))

/** `db` has the access of the package that bound the hook. The engine has the jobs of core. */
async function onChange(collection: string, context: ChangeContext) {
    if (startRules === undefined) throw new Error('automation: core gave no engine')
    const triggers = allEntries().flatMap(entry =>
        recordTriggers(entry.definitions)
            .filter(trigger => trigger.collection === collection)
            .map(trigger => ({ ref: qualifyRef(entry.pkg, trigger.id), entry, trigger }))
    )
    await startRules(triggers, context)
}

/** What an `after` hook of `users` gives. Only an update has `old`. */
interface ChangedUser extends Pick<ChangeContext, 'user'> {
    record: Row
    old?: Row | null
    seq: number
    db: ChangeContext['db'] & NonNullable<ChangeContext['commit']>['db']
}

/** Starts the rules of all packages for a change of a user. The row of a user is never deleted. */
export const onUserChange = (
    operation: 'create' | 'update',
    { record, old = null, user, seq, db }: ChangedUser
): Promise<void> =>
    onChange(COLLECTION_OF_SIGN_IN, {
        changes: [{ operation, id: record.id, record, old }],
        user,
        db,
        commit: { seq, db },
    })

// One hook for a collection, also when two packages have a trigger on it: the hook starts the rules of all of them, so a
// second hook would start each rule two times
const bound = new Set([COLLECTION_OF_SIGN_IN])

function bindHooks({ hooks }: AutomationParts['server'], definitions: AutomationDefinitions) {
    for (const { collection } of recordTriggers(definitions)) {
        if (bound.has(collection)) continue
        bound.add(collection)
        // Ferrobase refuses an address that the package cannot use
        hooks.beforeCommit(collection as Address, context => onChange(collection, context))
    }
}

/** Adds the entries of a package. Only core gives `ofCore`, which permits what it alone may define. */
export function addEntries(
    pkg: string,
    definitions: AutomationDefinitions,
    parts: AutomationParts,
    ofCore?: OfCore
): void {
    checkLoading(pkg)
    if (entries.has(pkg)) throw new Error(`automation: ${pkg} is registered`)
    const problems = entryProblems(pkg, definitions, parts, ofCore)
    if (problems.length > 0) throw new Error(problems.join('\n'))
    bindHooks(parts.server, definitions)
    if (recordTriggers(definitions).length > 0) defineDryRun(pkg, parts.server)
    const entry: Entry = {
        pkg,
        definitions,
        parts,
        triggerParts: new Map(Object.entries(parts.triggers ?? {})),
        waiting: new Set(ofCore?.waiting),
        sends: ofCore?.sends ?? {},
    }
    bindRecords?.(entry)
    entries.set(pkg, entry)
}

/** The parts of a trigger whose definition is in core. The area of core that has its collection gives them. */
export function provideTriggerParts(ref: string, parts: CoreTriggerParts): void {
    checkLoading(ref)
    const { pkg, id } = parseRefSafe(ref)
    const core = pkg === CORE_PKG_SLUG ? entries.get(pkg) : undefined
    const trigger = core?.definitions.triggers?.find(found => found.id === id)
    if (core === undefined || trigger === undefined) {
        throw new Error(`core has no trigger '${ref}'`)
    }
    if (core.triggerParts.has(id)) throw new Error(`the trigger '${ref}' has its parts`)
    const problems = partsProblems(core.parts.schema, trigger, parts)
    if (problems.length > 0) throw new Error(`'${ref}': ${problems.join('\n')}`)
    core.triggerParts.set(id, parts)
}

/** A check of a package on a rule that a user saves. It refuses with `reject`. */
export type RuleCheck = (rule: Row, db: Tx) => void | Promise<void>

const checks: RuleCheck[] = []

export function addRuleCheck(check: RuleCheck): void {
    checkLoading('a check of a rule')
    checks.push(check)
}

/** The checks of all packages. The first call ends the registration. */
export function ruleChecks(): readonly RuleCheck[] {
    isLoaded = true
    return checks
}

/** The entries of all packages. The first call ends the registration. */
export function allEntries(): readonly Entry[] {
    isLoaded = true
    return [...entries.values()]
}

export function findTrigger(ref: string) {
    const { pkg, id } = parseRefSafe(ref)
    const entry = allEntries().find(found => found.pkg === pkg)
    const trigger = entry?.definitions.triggers?.find(found => found.id === id)
    return entry && trigger ? { ref, entry, trigger } : undefined
}

/**
 * Whether nobody owns a record of the trigger, so that a personal rule never runs for it. Of a trigger that waits for its
 * parts, this is not known, and the answer is no.
 */
export function isOrgOnly({ parts, triggerParts, waiting }: Entry, trigger: TriggerDef): boolean {
    if ('synthetic' in trigger) return false
    const given = triggerParts.get(trigger.id)
    if (given?.owners !== undefined) return false
    if (given === undefined && waiting.has(trigger.id)) return false
    return ownerFieldOf(parts.schema, trigger) === undefined
}

export function findAction(ref: string) {
    const { pkg, id } = parseRefSafe(ref)
    const entry = allEntries().find(found => found.pkg === pkg)
    const action = entry?.definitions.actions?.find(found => found.id === id)
    return entry && action ? { entry, action } : undefined
}

/** The function of an action of core that sends a message. None for each other action. */
export function sendOf(ref: string): CoreSend | undefined {
    const found = findAction(ref)
    return found && ownValue(found.entry.sends, found.action.id)
}

/** Whether this server has the function of a native action. */
export const canRun = ({ parts, sends }: Entry, actionId: string) =>
    (ownValue(sends, actionId) ?? ownValue(parts.actions, actionId))?.run !== undefined

/** The key of the param of the action that is a secret. An action has one at most. */
export function secretParamOf(ref: string): string | undefined {
    const params = findAction(ref)?.action.params ?? []
    return params.find(param => 'secret' in param && param.secret)?.key
}

/**
 * The keys of the params that say who gets the message of an action. None for an unknown action.
 *
 * Call it only in a function or a hook. It ends the registration, so a call at the top of a file makes the
 * `provideAutomation` of the next package fail.
 */
export function recipientParams(ref: string): string[] {
    return (findAction(ref)?.action.params ?? [])
        .filter(param => 'recipient' in param && param.recipient)
        .map(({ key }) => key)
}
