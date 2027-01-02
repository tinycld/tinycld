// The triggers and actions that a package gives, as pure data. A collection is
// named by its address (`widgets/orders`, `users`). S can map each address to
// its row type ({ 'widgets/orders': { type: Order } }): then `tsc` checks the
// names of the collections and fields. The registry checks them at the load.

export type FieldType = 'text' | 'number' | 'boolean' | 'date' | 'select' | 'relation'

export type ConditionOp =
    | 'contains'
    | 'not_contains'
    | 'equals'
    | 'starts_with'
    | 'eq'
    | 'neq'
    | 'gt'
    | 'lt'
    | 'is_true'
    | 'is_false'
    | 'before'
    | 'after'
    | 'within_last_days'
    | 'is'
    | 'is_not'
    | 'is_empty'

type AnySchema = Record<string, { type: Record<string, unknown> }>
type CollectionsOf<S> = keyof S & string
type FieldsOf<S, C extends keyof S> = S[C] extends { type: infer T } ? keyof T & string : string

/** Only records whose fields equal these values. */
export type RelationMatch = Record<string, string | number | boolean>

/**
 * A trigger field entry: bare column key, or key + display-label override.
 * `markdown` marks a column that already holds markdown (a card description),
 * so a markdown param copies it as it is instead of escaping it.
 * `relationMatch` limits the records that a condition on a relation can name:
 * the picker lists only them, and the server refuses any other.
 */
export type FieldRef<F extends string = string> =
    | F
    | { key: F; label: string; markdown?: boolean; relationMatch?: RelationMatch }

export interface RecordTriggerDefBase<C extends string, F extends string> {
    id: string
    label: string
    collection: C
    on: 'create' | 'update' | 'delete'
    /** update triggers only: fire only when one of these columns changed */
    watch?: F[]
    /**
     * The fields that a rule reads. Without the list, each field but the json
     * and file fields, and the fields with a `read` rule in the schema.
     *
     * To name a field with a `read` rule shows it to each rule that may see
     * the fields of the trigger, whatever the read rule says. Name one only
     * when a rule needs it. A json or file field is an error.
     */
    fields?: FieldRef<F>[]
    /** override the auto-detected user/owner/author owner column */
    ownerField?: F
    /**
     * Values beyond the record's columns, computed per rule by the trigger's
     * `fields` function (`AutomationParts`). Rules read them as `fields.<key>`.
     */
    extraFields?: { key: string; label: string; type: FieldType }[]
}

export type RecordTriggerDef<S = AnySchema> = {
    [C in CollectionsOf<S>]: RecordTriggerDefBase<C, FieldsOf<S, C>>
}[CollectionsOf<S>]

/**
 * Core-only synthetic triggers with no backing record (core:schedule,
 * core:manual). The registry refuses one of a feature package.
 */
export interface SyntheticTriggerDef {
    id: string
    label: string
    synthetic: 'schedule' | 'manual'
}

export type TriggerDef<S = AnySchema> = RecordTriggerDef<S> | SyntheticTriggerDef

/** What a rule says about its trigger: the times of a schedule, or the web form that it is for. */
export interface TriggerConfig {
    readonly cron?: string
    readonly form?: string
}

/**
 * A value written by a record-op `set` entry:
 * - `{ param }`: the rule author supplies it (static value or template)
 * - `{ context }`: engine-provided — the trigger record's id, its collection
 *   name, or the executing rule's owner id
 * - literal: fixed at declaration time
 */
export type SetValue =
    | { param: string }
    | { context: 'record-id' | 'collection' | 'owner' }
    | string
    | number
    | boolean

export type RecordOp<F extends string = string> =
    | { type: 'update'; target: 'trigger-record'; set: Partial<Record<F, SetValue>> }
    | { type: 'delete'; target: 'trigger-record' }
    | { type: 'create'; set: Partial<Record<F, SetValue>> }

/** A param of a field of the collection: it has the type, options and relation target of the field */
export interface ColumnParamDef<F extends string = string> {
    key: string
    field: F
    label?: string
}

/** How a relation picker makes a new record. */
export interface RelationCreate {
    /** The picker entry, followed by the typed name: `New ticket "Printer jam"`. */
    label: string
    /** The field the typed name goes in. */
    nameField: string
    /** Added to the typed name when it does not already end with it. */
    nameSuffix?: string
    /** The field set to the person's user id. */
    ownerField?: string
    values?: Record<string, string | number | boolean>
}

/** Novel param (not a DB column) — declares its own type */
export interface TypedParamDef {
    key: string
    type: FieldType
    label?: string
    options?: string[]
    /**
     * The action cannot run without a non-empty value. Relation params are
     * always enforced; a TEXT param is optional by default, because most of
     * them legitimately accept an empty string.
     *
     * Some do not, such as the title of `core:notify`. With the mark, the
     * builder shows the problem when the user saves the rule. Without it, each
     * run fails.
     */
    required?: boolean
    /**
     * The value is a secret, such as a signing key. A client does not show it again.
     *
     * An action must not send the secret itself. A person who edits the rule keeps the stored secret and does not see it,
     * and can enter a new address: that address would then get the secret. Use it to sign, as `core:post-webhook` does.
     */
    secret?: true
    /**
     * The param names who a message is sent to (an email address). Web forms
     * refuse a recipient filled from a form's answers (`{{fields.…}}`) unless
     * the form asks for proof of work: otherwise a bot could make the server
     * send mail to any address. Declare it on every such param.
     */
    recipient?: boolean
    /**
     * The param is rendered as markdown (a card description). The server
     * escapes every value a template puts into it, so a form answer reads as
     * text and cannot add an image or a link.
     */
    markdown?: boolean
    /**
     * Required when `type` is 'relation' (validateDefinitions enforces both
     * directions): the ADDRESS of the collection that the record picker lists. A
     * column-referencing param inherits its target from the column instead;
     * this field exists so native actions — which reference no collection —
     * can offer a picker at all.
     */
    relationTarget?: string
    /**
     * Only records whose fields equal these values: the picker lists only
     * them, and the server refuses any other.
     */
    relationMatch?: Record<string, string | number | boolean>
    /**
     * The picker can make a new record of the target, named from the text a
     * person types. The client makes it as that person.
     */
    relationCreate?: RelationCreate
}

export type ParamDef<F extends string = string> = ColumnParamDef<F> | TypedParamDef

export type RecordOpActionDef<S = AnySchema> = {
    [C in CollectionsOf<S>]: {
        id: string
        label: string
        kind: 'record-op'
        collection: C
        op: RecordOp<FieldsOf<S, C>>
        params?: ParamDef<FieldsOf<S, C>>[]
    }
}[CollectionsOf<S>]

export interface NativeActionDef {
    id: string
    label: string
    kind: 'native'
    params?: TypedParamDef[]
}

export type ActionDef<S = AnySchema> = RecordOpActionDef<S> | NativeActionDef

export interface AutomationDefinitions<S = AnySchema> {
    triggers?: TriggerDef<S>[]
    actions?: ActionDef<S>[]
}
