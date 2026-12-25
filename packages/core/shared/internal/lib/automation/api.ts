// What the server functions of automation take and give.
import type {
    conditionsAstSchema,
    ruleActionSchema,
} from '@tinycld/core/shared/internal/lib/automation/schemas'
import type {
    ActionDef,
    FieldType,
    RecordOp,
    RelationCreate,
    SyntheticTriggerDef,
    TriggerConfig,
} from '@tinycld/core/shared/lib/automation/types'
import type { z } from 'zod'

/**
 * What a rule holds in place of a secret of an action. A write with it keeps the stored secret, a write with another
 * text replaces it, and a write with an empty text removes it.
 */
export const SAVED_SECRET = '__saved__'

/**
 * The longest secret of an action, in the units of `String.length`. A signing secret has less than 100, but a token can
 * be a JWT with the groups of a person, which has some thousands. A usual web server takes no header above 8 KB.
 */
export const SECRET_MAX = 4096

/** Why a personal rule cannot have a trigger with `orgOnly`. The builder and the server say the same. */
export const TRIGGER_ORG_ONLY =
    'Only a rule of the organization can use this trigger. A personal rule with it never runs.'

export type ConditionsAst = z.infer<typeof conditionsAstSchema>
export type RuleActionItem = z.infer<typeof ruleActionSchema>

export interface CatalogField {
    key: string
    label: string
    type: FieldType
    options?: string[]
    /** The address of the collection. */
    relationTarget?: string
    /** The field of the target that names a record. */
    displayField?: string
    relationMatch?: Record<string, string | number | boolean>
    relationCreate?: RelationCreate
}

export interface CatalogParam {
    key: string
    label: string
    field: CatalogField
    /** The value can hold placeholders. */
    template: boolean
    /** The action cannot run without a value. */
    required: boolean
    /** The value is a secret: a client writes it, and does not show it again. */
    secret?: true
}

export interface CatalogTrigger {
    ref: string
    pkg: string
    label: string
    /** Only for a trigger with no record. */
    synthetic?: SyntheticTriggerDef['synthetic']
    collection?: string
    /** Nobody owns its records, so a personal rule would never run. */
    orgOnly?: true
    fields: CatalogField[]
}

export interface CatalogAction {
    ref: string
    pkg: string
    label: string
    kind: ActionDef['kind']
    /** Only for a record action, as the two below. */
    collection?: string
    opType?: RecordOp['type']
    opTarget?: 'trigger-record'
    params: CatalogParam[]
    /** The server can run it. */
    available: boolean
}

export interface CatalogResponse {
    triggers: CatalogTrigger[]
    actions: CatalogAction[]
}

/** What `<package>.automationDryRun` takes, of the package that has the trigger. */
export interface DryRunRequest {
    trigger: string
    /** The trigger config of the rule: a web form rule tests only the submissions of its form. */
    triggerConfig?: TriggerConfig
    conditions: ConditionsAst
    /** Without it `personal`: only the events of the caller. An owner or an admin can test a rule of the organization. */
    scope?: 'personal' | 'org'
}

export interface DryRunMatch {
    id: string
    /** The fields of the trigger that the caller may read. A long text is cut. */
    summary: Record<string, unknown>
}

export interface DryRunResponse {
    /** The records that the test looked at: of the newest 50, those for which the rule runs. */
    total: number
    matches: DryRunMatch[]
}

/** The run starts later, in a job. Its end is in the history, also when the conditions do not match. */
export interface RunResponse {
    queued: true
}
