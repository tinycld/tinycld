import {
    and,
    bool,
    collection,
    date,
    enumOf,
    eq,
    exists,
    int,
    isNull,
    json,
    ne,
    not,
    or,
    type RowProxy,
    real,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'
// A relative path: Ferrobase refuses an import by a package name in a schema
import { org } from './org'
import { isOwnerOrAdmin, notGuest } from './roles'

const ruleFields = {
    name: text({ required: true }),
    scope: enumOf(['personal', 'org'], { required: true }),
    // A rule acts with the rights of its owner
    owner: relation('users', { required: true, onDelete: 'cascade' }),
    trigger_ref: text({ required: true }),
    trigger_config: json(),
    conditions: json(),
    actions: json(),
    enabled: bool({ default: true }),
    // The time from which the rule works: a record that was written before it starts no run. The server sets it when the
    // rule is made on, turned on, or gets another trigger. Empty in a rule from before the field: it works for all
    enabled_at: date(),
    stop_processing: bool({ default: false }),
    position: int({ default: 0 }),
    // Failures in a row
    failed_runs: int({ default: 0 }),
    // Only for a schedule. The server sets it
    next_run_at: date(),
    // About the bytes that the full rule takes in the memory of server code, so that a job can ask before it reads the
    // rule. The server sets it at each write. Empty after raw SQL, and in a rule that no write changed since the
    // field came with the migration 0015. Nobody then knows the size, so an empty one counts as too large
    size: int(),
}

const isMine = (row: RowProxy<typeof ruleFields>) => eq(row.owner, user.id)

const canWriteRule = (row: RowProxy<typeof ruleFields>) =>
    or(
        and(notGuest(), eq(row.scope, 'personal'), isMine(row)),
        and(isOwnerOrAdmin(), eq(row.scope, 'org'))
    )

// `required` refuses only null, not an empty text
const isNamed = (row: RowProxy<typeof ruleFields>) => and(ne(row.name, ''), ne(row.trigger_ref, ''))

const rules = collection({
    fields: ruleFields,
    indexes: [
        // With all fields that the job of an event counts, lists and sorts by, for the same reason as the next one
        {
            fields: [
                'trigger_ref',
                'enabled',
                'scope',
                'owner',
                'position',
                'size',
                'enabled_at',
                'id',
            ],
        },
        // With all fields that the delete of a user counts and lists by, so that it reads no rule: they can be large
        { fields: ['owner', 'scope', 'enabled', 'id'] },
        // With all fields that the job of the schedules lists by
        { fields: ['enabled', 'next_run_at', 'scope', 'owner', 'size', 'id'] },
    ],
    // Each member sees which rules the organization has. A condition can have an email address or words of a subject, and
    // an action the address of a web hook with a key in it, so only a person who can change the rule reads them
    fieldRules: { conditions: { read: canWriteRule }, actions: { read: canWriteRule } },
    rules: {
        read: row => and(notGuest(), or(eq(row.scope, 'org'), isMine(row))),
        create: row => and(canWriteRule(row), isMine(row), isNamed(row)),
        update: row => and(canWriteRule(row), isNamed(row)),
        delete: canWriteRule,
    },
})

const rule_runs = collection({
    fields: {
        rule: relation('rules', { required: true, onDelete: 'cascade' }),
        fired_at: date({ required: true }),
        finished_at: date(),
        matched: bool({ default: false }),
        trigger_summary: json(),
        results: json(),
        error: text(),
        collection: text(),
        record_id: text(),
        // The actions and values of a run that is not finished
        run_plan: json(),
        // The package that registered the trigger, as it was at the run: an edit of the rule moves no old value to
        // another package. The server sets it. With none, only an owner or an admin reads the run
        trigger_pkg: text(),
        // The run holds no value of a record, as one that was refused: its owner still reads why
        is_blank: bool(),
    },
    indexes: [{ fields: ['rule', 'fired_at'] }, { fields: ['record_id'] }],
    rules: {
        // A run can hold the values of a record, so a member sees no run of an organization rule, and no run with values
        // of a package whose level for them is `none`
        read: row =>
            and(
                notGuest(),
                or(
                    isOwnerOrAdmin(),
                    eq(row.is_blank, true),
                    and(
                        not(isNull(row.trigger_pkg)),
                        not(
                            exists(org.org_pkg_access, level =>
                                and(
                                    eq(level.user, user.id),
                                    eq(level.pkg, row.trigger_pkg),
                                    eq(level.access, 'none')
                                )
                            )
                        )
                    )
                ),
                or(
                    exists(rules, rule =>
                        and(
                            eq(rule.id, row.rule),
                            eq(rule.scope, 'personal'),
                            eq(rule.owner, user.id)
                        )
                    ),
                    and(
                        isOwnerOrAdmin(),
                        exists(rules, rule => and(eq(rule.id, row.rule), eq(rule.scope, 'org')))
                    )
                )
            ),
    },
})

// No rule: only server code reads and writes a secret of an action
const rule_secrets = collection({
    fields: {
        // Not a relation: the row is written before the rule exists
        rule: text({ required: true }),
        action_uid: text({ required: true }),
        value: text({ required: true }),
    },
    indexes: [{ fields: ['rule', 'action_uid'], unique: true }],
})

const optionFields = {
    app: text({ required: true }),
    // The name that the model sees. It is not the name of the label, which other people can change
    name: text({ required: true }),
    // Not cascade: the delete of a label would take away an option of the organization with no sign
    label: relation('labels', { required: true, onDelete: 'restrict' }),
    assign_when: text({ required: true }),
    auto_action: bool({ default: false }),
    position: int({ default: 0 }),
    // Empty: the row of the organization
    user: relation('users', { onDelete: 'cascade' }),
    // The server sets it: the id of the user, or `organization`. SQLite counts two empty users as different, so a
    // unique index on `user` would not hold for the rows of the organization
    scope: text(),
}

const mayWriteOption = (row: RowProxy<typeof optionFields>) =>
    or(and(isOwnerOrAdmin(), isNull(row.user)), and(notGuest(), eq(row.user, user.id)))

// The id of the personal label of another user is not a secret, so its use needs a check
const maySaveOption = (row: RowProxy<typeof optionFields>) =>
    and(
        or(
            and(
                isOwnerOrAdmin(),
                isNull(row.user),
                exists(org.labels, label => and(eq(label.id, row.label), eq(label.scope, 'shared')))
            ),
            and(
                notGuest(),
                eq(row.user, user.id),
                or(
                    exists(org.labels, label =>
                        and(eq(label.id, row.label), eq(label.scope, 'shared'))
                    ),
                    exists(org.labels, label =>
                        and(eq(label.id, row.label), eq(label.user, user.id))
                    )
                )
            )
        ),
        ne(row.app, ''),
        ne(row.name, ''),
        ne(row.assign_when, '')
    )

const classifier_labels = collection({
    fields: optionFields,
    indexes: [
        { fields: ['app', 'scope', 'label'], unique: true },
        { fields: ['app', 'scope', 'name'], unique: true },
        { fields: ['app', 'user', 'position'] },
    ],
    rules: {
        read: row => and(notGuest(), or(isNull(row.user), eq(row.user, user.id))),
        create: maySaveOption,
        update: maySaveOption,
        delete: mayWriteOption,
    },
})

// The result for one record and one user. Only server code writes it. A daily job deletes the old ones
const classifications = collection({
    fields: {
        app: text({ required: true }),
        collection: text({ required: true }),
        record_id: text({ required: true }),
        user: relation('users', { required: true, onDelete: 'cascade' }),
        classifier_label: relation('classifier_labels', { onDelete: 'setNull' }),
        // A copy: the result keeps the name when the row of the classifier is gone
        label_name: text(),
        confidence: real(),
        probabilities: json<Record<string, number>>(),
        stage: enumOf(['metadata', 'full']),
        model: text(),
        cost_usd: real(),
        preview: bool({ default: false }),
        applied_action: text(),
        error: text(),
        created: date({ required: true }),
        // `created` of the last result that is no preview. A preview takes the row and leaves this as it is, so that the
        // package hears of that result and of no older one
        real_created: date(),
    },
    indexes: [
        { fields: ['collection', 'record_id', 'user'], unique: true },
        { fields: ['user', 'app', 'created'] },
        // For the daily job that deletes the old ones
        { fields: ['created'] },
        // The delete of an option clears this field, and would else read the full table
        { fields: ['classifier_label'] },
    ],
    rules: {
        read: row => and(notGuest(), eq(row.user, user.id)),
    },
})

// No rule: only server code asks for a classification. A row is there until its result is saved, so a second request for
// the same record and user finds it. No evidence goes in it
const classifier_requests = collection({
    fields: {
        app: text({ required: true }),
        collection: text({ required: true }),
        record_id: text({ required: true }),
        user: relation('users', { required: true, onDelete: 'cascade' }),
        preview: bool({ default: false }),
        // The step whose job is waiting. A job of an older step does nothing
        step: int({ default: 0 }),
        created: date({ required: true }),
    },
    indexes: [{ fields: ['user', 'collection', 'record_id'], unique: true }],
})

// The spend of one month. Only server code writes it
const classifier_usage = collection({
    fields: {
        month: text({ required: true }),
        cost_usd: real({ default: 0 }),
        calls: int({ default: 0 }),
    },
    indexes: [{ fields: ['month'], unique: true }],
    rules: { read: isOwnerOrAdmin },
})

// No rule. A provider sends a delivery again with the same id, and the unique index stops the second run
const webhook_deliveries = collection({
    fields: {
        source: text({ required: true }),
        delivery_id: text({ required: true }),
        event: text(),
        // Null after the end of the job: a body can be private
        body: text(),
        received_at: date({ required: true }),
    },
    indexes: [{ fields: ['source', 'delivery_id'], unique: true }, { fields: ['received_at'] }],
})

export const automation = {
    rules,
    rule_runs,
    rule_secrets,
    classifier_labels,
    classifications,
    classifier_requests,
    classifier_usage,
    webhook_deliveries,
}
