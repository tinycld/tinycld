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

export interface DryRunRequest {
    trigger: string
    /** The trigger config of the rule: a web form rule tests only the submissions of its form. */
    triggerConfig?: TriggerConfig
    conditions: ConditionsAst
}

export interface DryRunMatch {
    id: string
    summary: Record<string, unknown>
}

export interface DryRunResponse {
    total: number
    matches: DryRunMatch[]
}

export interface RunResponse {
    queued: boolean
}
