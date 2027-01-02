// What the jobs of a run give one another: the plan in the row of the run, and the payload of a step.

import type { ReadDb, Rec } from 'ferrobase:server'
import type { Row } from '@tinycld/core/server/internal/automation/parts'
import type { RuleActionItem } from '@tinycld/core/shared/internal/lib/automation/api'
import { parseRefSafe } from '@tinycld/core/shared/internal/lib/automation/helpers'
import type { FieldType } from '@tinycld/core/shared/lib/automation/types'

export interface ActionResult {
    ref: string
    status: 'ok' | 'error' | 'skipped'
    message?: string
    /** A limit of sends stopped the action. */
    limitReached?: true
    /** A value of the record can be the cause of the error, so it is no failure of the rule. */
    ofValue?: true
}

interface FieldName {
    key: string
    label: string
    type: FieldType
}

/** Only the start of a long text of the record. `length` is that of the full text, in units of UTF-16. */
export interface CutField extends FieldName {
    value: string
    cut: true
    length: number
}

/** A value that the rule may use. The key of a value that is no field of the record starts with `fields.`. */
export type PlannedField = (FieldName & { value: unknown; cut?: undefined }) | CutField

/**
 * What a run does, as it was at the event: an edit of the rule during the run changes nothing. The owner of the rule
 * reads the row, so the plan has only the values that this user may see, and no secret. A long text of the record is cut
 * (`fittedPlan`), and the step that needs it reads the row (`fieldValues`).
 */
export interface RunPlan {
    trigger: string
    /** An edit can give the rule another owner, whose access the old actions must not get. */
    owner: string
    depth: number
    /** "Run now" also runs a rule that is off. */
    evenIfOff: boolean
    actions: RuleActionItem[]
    /** Null for a run with no record. */
    fields: PlannedField[] | null
    /** The `sizeOfRow` of the row that a step reads for a cut text, with the fields that the plan does not have. */
    rowSize: number
}

export interface StepPayload {
    /**
     * The runs that one job started for an event, in their order. The first one runs now. An event with many rules has
     * more of these lists, and their actions can run at the same time.
     */
    runIds: string[]
    action: number
}

export const STEP_JOB = 'automation-step'
/** Ends the run of a step whose last attempt gave no result. Its payload is that of the step. */
export const STEP_GUARD_JOB = 'automation-step-guard'

export const RULE_OFF = 'This rule was turned off before the run ended.'
/** For a write that did not end in time. */
export const TOO_SLOW = 'The server was too slow to run this rule. The rule did not cause this.'

/** A job with many parts hands the rest to a new job after this time. The server stops a job at 10 s. */
export const JOB_TIME = 5_000

/**
 * The most runs that one transaction writes for an event. A transaction can take 1 s of CPU time and 3 s of the
 * clock, which is not enough for so many on a slow server or with slow hooks: each new attempt of the job then takes a
 * smaller part (`roomOf` in `dispatch.ts`).
 */
export const MAX_RUNS = 100

export type Run = Rec<'core/rule_runs'>
export type Rule = Rec<'core/rules'>

/** `trigger_pkg` of a run: the level `none` of this package hides the run from a member. */
export const packageOfTrigger = (triggerRef: string) => parseRefSafe(triggerRef).pkg

/** As `packageOfTrigger`, of the trigger that the rule has now. It reads no large field of the rule. */
export async function packageOfRule(db: ReadDb, ruleId: string): Promise<string | null> {
    const [rule] = await db.find('core/rules', {
        where: { id: { _eq: ruleId } },
        fields: ['trigger_ref'],
        limit: 1,
    })
    return rule === undefined ? null : packageOfTrigger(rule.trigger_ref)
}

export const planOf = (run: Run) => (run.run_plan ?? null) as RunPlan | null
export const resultsOf = (run: Run) => (run.results ?? []) as ActionResult[]

export const isOfRecord = ({ key }: Pick<PlannedField, 'key'>) => !key.startsWith('fields.')

/** The start of a cut text, with a sign that it is not all of it. */
export const startOf = ({ value }: CutField) => `${value}…`

/** The keys of the fields whose value in `visibleRecord` is only the start. */
export const cutFieldsOf = (fields: readonly PlannedField[] | null) =>
    (fields ?? []).flatMap(({ key, cut }) => (cut ? [key] : []))

/** The record as the rule sees it. */
export function visibleRecord({ record_id }: Run, { fields }: RunPlan): Row | null {
    if (!record_id || fields === null) return null
    const values = fields
        .filter(isOfRecord)
        .map(field => [field.key, field.cut ? startOf(field) : field.value])
    return { ...Object.fromEntries(values), id: record_id }
}
