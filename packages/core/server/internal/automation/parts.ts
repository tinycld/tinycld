// The types of what a package gives for its triggers and actions. `server/automation/registry` makes them public.

import type { Address, New, ReadDb, Rec, UserDb } from 'ferrobase:server'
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
    /** A name of more than 200 bytes has only its start here when the rule is gone before the call. */
    rule: { id: string; name: string }
    /** The id of the run in the history. */
    runId: string
    record: Row | null
    /**
     * The fields of which `record` has only the start of a long text, or nothing. Empty when the server read the row. It
     * does not when the row is gone or its texts are too long, or when no attempt could finish the run: then `record` has
     * only the `id`.
     */
    cutFields: readonly string[]
    matched: boolean
    failed: boolean
    /**
     * A limit of sends skipped at least one action: that of the rule, that of its owner, or that of the mail server.
     * Such a skip does not make `failed` true.
     */
    limitReached: boolean
}

export interface ReadContext {
    readonly db: ReadDb
}

/** `db` has full authority, so give only what this user may see. */
export interface FilesContext extends ReadContext {
    /** The owner of a personal rule. Null for a rule of the organization. */
    readonly ownerId: string | null
}

export interface FieldsContext extends ReadContext {
    /** Null for a rule of the organization. */
    ownerId: string | null
    config: TriggerConfig
    record: Row
}

/**
 * The transaction of an action. It has no `batch`: a batch does not give the versions of its records. For the same
 * reason `create` and `update` take no `record: false`: each gives its record, whose version the mark of the rule needs.
 */
export type ActionTx = Pick<UserDb, 'get' | 'find' | 'delete'> & {
    create<A extends Address>(collection: A, record: New<NoInfer<A>>): Promise<Rec<A>>
    update<A extends Address>(
        collection: A,
        id: string,
        set: Partial<New<NoInfer<A>>>
    ): Promise<Rec<A>>
}

export interface ActionContext {
    readonly rule: { id: string; name: string; scope: 'personal' | 'org' }
    readonly owner: { id: string; role: Role }
    /** One action can serve many triggers. `collection` is the address of `record`, or null when there is none. */
    readonly trigger: { ref: string; collection: string | null }
    /**
     * The declared params that the rule gives, as texts, with the placeholders filled in. A placeholder of a field that
     * the rule does not see is an empty text. A param with `secret` has the secret: put it in no text of an error.
     */
    readonly params: Readonly<Record<string, string>>
    /** Null for a run by hand or by a schedule. */
    readonly record: Row | null
    /**
     * The fields of `record` that have only the start of a long text, with `…` at the end. `row` and the params have the
     * full text, as long as the row still has it, the rule may see it, and the texts of the step and the other fields of
     * the row are not larger than `MAX_STEP_TEXT` together.
     */
    readonly cutFields: readonly string[]
    /** It has the rules of the owner. It only reads: `write` gives the one that writes. */
    readonly db: ReadDb
    /** It ends the action at its time limit. */
    readonly signal: AbortSignal
    /**
     * Writes in one transaction, with the rules of the owner. Each record that `tx` writes tells its triggers which rule
     * wrote it. So the rule does not start itself, and rules that start each other stop.
     *
     * Call it one time and make all the writes in `run`: a second call is an error, also when the first one failed and
     * wrote nothing. So catch a `conflict` in `run`, or call `skip` after it. When the step runs again after the write,
     * `run` does not run, and the answer is the stored one. So the answer must be JSON. A transaction has 1 s.
     *
     * Open: a record that a hook of a package writes because of this write has no such mark. Its triggers start at depth
     * 0, so a hook must not write a record that starts the same rule again. A mention of a comment is no such case:
     * its trigger reads the mark of the comment (`causeOf`).
     *
     * A write that is open at the time limit is rolled back.
     */
    write<T>(run: (tx: ActionTx) => Promise<T>): Promise<T>
    /**
     * The files of the record, from the `files` function of its package. None when the record is gone, or when the owner
     * of a personal rule may not see it now.
     */
    files(): Promise<TriggerFile[]>
    /**
     * The fields of the record that the trigger shows, then the dynamic fields, such as the answers of a form. With no
     * record there are only the dynamic ones.
     *
     * An empty value is null, and so is an answer that is no number in a number field. A date is a number, as in a
     * record: milliseconds since 1970 UTC, and a day with no time is its midnight in UTC. A relation is the name of
     * its record, when the owner of the rule may see it.
     *
     * The values are of the event. For a field of `cutFields`, this reads the row as it is now: when its text changed, is
     * gone, is hidden from the owner of a personal rule or is too large, the value is the start with `…`.
     */
    row(): Promise<{ label: string; type: FieldType; value: string | number | boolean | null }[]>
    /** Ends the action. The run shows the reason, and it is no failure. */
    skip(reason: string): never
}

/**
 * A person can test the conditions of a rule on the newest records. Then `accepts`, `owners`, `wantsRule` and `fields`
 * run too, and all that they get is of this person: `db` has the rules of the person, and the record has no key for a
 * field that the person may not read. Read only through this `db`: the `db` of `ferrobase:server` does not work in such a
 * test.
 */
export interface TriggerParts {
    /** Whether the change is this event at all. When it is not, no rule runs, of a person or of the organization. */
    accepts?(record: Row, ctx: ReadContext): boolean | Promise<boolean>
    /**
     * The ids of the users to whom the event belongs. Without it: `ownerField`, else `user`, `owner` or `author`.
     *
     * `record` has only the id, the fields that the trigger shows, the owner field and `ownerFields`, with the values of
     * the event. So the owner of now does not get the values from before.
     */
    owners?(record: Row, ctx: ReadContext): string[] | Promise<string[]>
    /** The other fields that `owners` reads. No rule sees them. */
    ownerFields?: readonly string[]
    /** Whether the rule with this config is about the record. */
    wantsRule?(config: TriggerConfig, record: Row): boolean
    /** The filter of the records that such a test reads, in the filter JSON of Ferrobase. Null reads none. */
    dryRunWhere?(config: TriggerConfig): Record<string, unknown> | null
    /** The values of the extra fields, and those that only the rule knows. A trigger with `extraFields` needs it. */
    fields?(ctx: FieldsContext): DynamicField[] | Promise<DynamicField[]>
    /** Whether this server can fill the extra field. The catalog leaves out the others. */
    offersField?(key: string): boolean
    /**
     * Told after a run, at least one time: a job makes the call, and it runs again after a stop of the server, an error of
     * the function, or a call of more than `PACKAGE_TIME`. So give a notification a key of its own for each notice, such
     * as one with `runId`, and write data that a second call does not change. After the last attempt, the notice is lost.
     * A run that the server refused, or that it ended after 30 days with no end, makes no notice. So a missing notice
     * does not say that there was no run.
     *
     * A run that ends because the owner of the rule lost the right to it does make a notice, also with the record. So
     * give the owner no value of the record from here.
     */
    onRun?(outcome: RunOutcome, ctx: ReadContext): void | Promise<void>
}

export interface ActionParts {
    /** A native action needs it, and a record action has none. */
    run?(ctx: ActionContext): Promise<void>
    /**
     * By relation param: whether the rule may use the record. Each relation param needs one. The owner of the rule can
     * read the record, and it agrees with `relationMatch`. The user gets one text for each refusal, also for an error
     * of the function.
     */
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
    /**
     * By collection: whether an email of a rule (`core:send-email`) may be sent for this record. A text is the reason
     * why not, and the history shows it. Use it to stop a loop, such as for a mail that a machine wrote. It is not asked
     * for a webhook.
     *
     * `record` is as for `files`. When it is gone, or the owner of a personal rule may not see it, the email is skipped
     * with no call. When the function throws, the email is not sent, and the history does not show the text of the error.
     */
    sendGuards?: Record<
        string,
        (record: Row, ctx: ReadContext) => string | null | Promise<string | null>
    >
    /**
     * By collection: the files of a trigger record, as it is now. For a personal rule, `record` has no key for a field
     * that the owner of the rule may not see. For a rule of the organization it has all the fields.
     */
    files?: Record<string, (record: Row, ctx: FilesContext) => Promise<TriggerFile[]>>
    /**
     * By collection of the package: the name of a record, in a text of a rule and in `row`. Without it: the first field
     * of `name`, `title`, `label`, `subject`, `display_name`, `email` and `username` that has a text, else the id.
     * `record` has no key for a field that the owner of the rule may not see, and `db` has the rules of this user.
     */
    recordLabels?: Record<string, (record: Row, ctx: ReadContext) => string | Promise<string>>
}

/** The parts of a trigger whose definition is in core, from the area that has its collection. */
export interface CoreTriggerParts extends TriggerParts {
    /** As `files` of `AutomationParts`. */
    files?(record: Row, ctx: FilesContext): Promise<TriggerFile[]>
    /**
     * For a record that a hook makes because of a write of another record: that other record. When a rule made that
     * write, this record counts as written by the rule too. Without it, the chain of the rules starts again at 0.
     */
    causeOf?(record: Readonly<Record<string, unknown>>): { collection: string; id: string }
}
