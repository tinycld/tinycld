// The types of what a package gives for its triggers and actions. `server/automation/registry` makes them public.

import type { ReadDb, UserDb } from 'ferrobase:server'
import type { FieldType, TriggerConfig } from '@tinycld/core/shared/lib/automation/types'

/** A record of a collection that core does not know. */
export type Row = { readonly id: string } & Readonly<Record<string, unknown>>
export type Role = 'owner' | 'admin' | 'member' | 'guest'

/** A field of the schema. A rule never reads a json or file field. `target` is an address. */
export type FieldShape = (
    | { readonly type: Exclude<FieldType, 'select' | 'relation'> | 'json' | 'file' }
    | { readonly type: 'select'; readonly options: readonly string[] }
    | { readonly type: 'relation'; readonly target: string }
) & {
    /** The schema has a `read` rule for the field, so not each reader of the record sees it. */
    readonly hasReadRule?: true
}

/** The fields of collections, by the address of the collection. */
export type SchemaShape = Readonly<
    Record<string, { readonly fields: Readonly<Record<string, FieldShape>> }>
>

/** A value of a rule that is no field of the record, such as one answer of a form. */
export interface DynamicField {
    key: string
    label: string
    type: FieldType
    value: unknown
    options?: string[]
}

export interface TriggerFile {
    /** The question or the field that the file answers. */
    field: string
    name: string
    fileId: string
}

/** What one rule did with one event. `record` is null for a run by hand or by a schedule. */
export interface RunOutcome {
    rule: { id: string; name: string }
    record: Row | null
    matched: boolean
    failed: boolean
}

export interface ReadContext {
    readonly db: ReadDb
}

export interface FieldsContext extends ReadContext {
    /** Null for a rule of the organization. */
    ownerId: string | null
    config: TriggerConfig
    record: Row
}

export interface ActionContext {
    readonly rule: { id: string; name: string; scope: 'personal' | 'org' }
    readonly owner: { id: string; role: Role }
    /** The placeholders are filled in. */
    readonly params: Readonly<Record<string, string>>
    /** Null for a run by hand or by a schedule. */
    readonly record: Row | null
    /** It has the rules of the owner. */
    readonly db: UserDb
    /** It ends the action at its time limit. */
    readonly signal: AbortSignal
    /** Writes `record`. A trigger that the write sets off knows how many rules came before it. */
    write<T>(
        record: { collection: string; id: string },
        run: (tx: UserDb) => Promise<T>
    ): Promise<T>
    files(): Promise<TriggerFile[]>
    /** The fields of the record that the trigger shows, as texts. */
    row(): Promise<{ label: string; value: string }[]>
    /** Ends the action. The run shows the reason, and it is no failure. */
    skip(reason: string): never
}

export interface TriggerParts {
    /** Whether the change is this event at all. When it is not, no rule runs, of a person or of the organization. */
    accepts?(record: Row, ctx: ReadContext): boolean | Promise<boolean>
    /** The ids of the users to whom the event belongs. Without it: `ownerField`, else `user`, `owner` or `author`. */
    owners?(record: Row, ctx: ReadContext): string[] | Promise<string[]>
    /** Whether the rule with this config is about the record. */
    wantsRule?(config: TriggerConfig, record: Row): boolean
    /** The filter of the records that a dry run reads. Null reads none. */
    dryRunWhere?(config: TriggerConfig): Record<string, unknown> | null
    /** The values of the extra fields, and those that only the rule knows. */
    fields?(ctx: FieldsContext): DynamicField[] | Promise<DynamicField[]>
    /** Whether this server can fill the extra field. The catalog leaves out the others. */
    offersField?(key: string): boolean
    /** Told after each run. */
    onRun?(outcome: RunOutcome, ctx: ReadContext): void | Promise<void>
}

export interface ActionParts {
    /** A native action needs it. */
    run?(ctx: ActionContext): Promise<void>
    /** By relation param: whether the rule may use the record. Each relation param needs one. */
    mayUseRecord?: Record<string, (id: string, ctx: ActionContext) => Promise<boolean>>
}

export interface AutomationParts {
    /** The package's own objects of `ferrobase:server`. Core acts on its collections only through them. */
    server: Pick<typeof import('ferrobase:server'), 'hooks' | 'db' | 'rpc'>
    /**
     * Each collection that the definitions name, and the target of each relation that a rule reads or sets. It is
     * plain data, because server code cannot import the value of a schema.
     */
    schema: SchemaShape
    /** By trigger id. */
    triggers?: Record<string, TriggerParts>
    /** By action id. A native action must be here. */
    actions?: Record<string, ActionParts>
    /** By collection: a send for this record is skipped with the reason. */
    sendGuards?: Record<
        string,
        (record: Row, ctx: ReadContext) => string | null | Promise<string | null>
    >
    /** By collection: the files of a trigger record. */
    files?: Record<string, (record: Row, ctx: ReadContext) => Promise<TriggerFile[]>>
}

/** The parts of a trigger whose definition is in core, from the area that has its collection. */
export interface CoreTriggerParts extends TriggerParts {
    files?(record: Row, ctx: ReadContext): Promise<TriggerFile[]>
}
