import type { Address, Tx } from 'ferrobase:server'
import {
    entryProblems,
    lacksFieldsFunction,
    NO_FIELDS_FUNCTION,
    type OfCore,
} from '@tinycld/core/server/internal/automation/checks'
import type {
    AutomationParts,
    CoreTriggerParts,
    Row,
} from '@tinycld/core/server/internal/automation/parts'
import { CORE_PKG_SLUG } from '@tinycld/core/shared/internal/lib/automation/core-defs'
import { parseRefSafe } from '@tinycld/core/shared/internal/lib/automation/helpers'
import type {
    AutomationDefinitions,
    RecordTriggerDef,
} from '@tinycld/core/shared/lib/automation/types'

export interface Entry {
    pkg: string
    definitions: AutomationDefinitions
    parts: AutomationParts
    /** By trigger id: those of `parts`, and those that `provideTriggerParts` gave later in the load. */
    triggerParts: Map<string, CoreTriggerParts>
    /** The triggers that no rule can use before `provideTriggerParts` gives their parts. */
    waiting: ReadonlySet<string>
}

// Each start of the server code makes the same list, so it is no state that one call leaves for the next
const entries = new Map<string, Entry>()
let isLoaded = false

/** Ferrobase refuses a hook after the load. This also refuses an entry with no hook, which would come and go. */
function checkLoading(what: string) {
    if (isLoaded) throw new Error(`${what}: give the parts while the server code loads`)
}

// The sign-in system makes a user with no `before` and no `beforeCommit` hook. An event can be lost when the server
// stops between the commit and the `after` hook, so each other collection has the sure one.
const COLLECTION_OF_SIGN_IN = 'users'

// The engine starts the rules here
const onChange = () => {}

function bindHooks({ hooks }: AutomationParts['server'], definitions: AutomationDefinitions) {
    const triggers = (definitions.triggers ?? []).filter(
        (trigger): trigger is RecordTriggerDef => !('synthetic' in trigger)
    )
    const ofUsers = triggers.filter(({ collection }) => collection === COLLECTION_OF_SIGN_IN)
    for (const on of new Set(ofUsers.map(trigger => trigger.on))) {
        // The function is the same for the three operations, and the types have one signature for each
        hooks.after(COLLECTION_OF_SIGN_IN, on as 'create', onChange)
    }
    const others = triggers.filter(trigger => !ofUsers.includes(trigger))
    for (const collection of new Set(others.map(trigger => trigger.collection))) {
        // Ferrobase refuses an address that the package cannot use
        hooks.beforeCommit(collection as Address, onChange)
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
    entries.set(pkg, {
        pkg,
        definitions,
        parts,
        triggerParts: new Map(Object.entries(parts.triggers ?? {})),
        waiting: new Set(ofCore?.waiting),
    })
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
    if (lacksFieldsFunction(trigger, parts)) throw new Error(`'${ref}': ${NO_FIELDS_FUNCTION}`)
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

/**
 * The keys of the params that say who gets the message of an action. None for an unknown action.
 *
 * Call it only in a function or a hook. It ends the registration, so a call at the top of a file makes the
 * `provideAutomation` of the next package fail.
 */
export function recipientParams(ref: string): string[] {
    const { pkg, id } = parseRefSafe(ref)
    const entry = allEntries().find(found => found.pkg === pkg)
    const action = entry?.definitions.actions?.find(found => found.id === id)
    return (action?.params ?? [])
        .filter(param => 'recipient' in param && param.recipient)
        .map(({ key }) => key)
}
