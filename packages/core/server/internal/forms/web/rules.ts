// What rules do with the submissions of a web form: the parts of the trigger `core:form-submitted`, the notice of a
// failed destination, and the proof of work that a rule needs when it sends to an address of a visitor.
//
// A visitor chooses each answer. The engine escapes a value for the place where an action puts it, and it fills a text
// one time. Nothing here puts an answer in any other place.
import { db, hooks, kv, type ReadDb, type Rec, reject, type Tx } from 'ferrobase:server'
import {
    type DynamicField,
    provideRuleCheck,
    type Row,
    type RunOutcome,
    recipientParams,
} from '@tinycld/core/server/automation/registry'
import { provideTriggerParts } from '@tinycld/core/server/internal/automation'
import { hostRecordFiles } from '@tinycld/core/server/internal/forms/host-files'
import { formHost } from '@tinycld/core/server/internal/forms/hosts'
import { storedDefinition } from '@tinycld/core/server/internal/forms/stored-definition'
import { notifyAdministrators } from '@tinycld/core/server/internal/notify'
import { CORE_PKG_SLUG } from '@tinycld/core/shared/internal/lib/automation/core-defs'
import { qualifyRef } from '@tinycld/core/shared/internal/lib/automation/helpers'
import { renderTemplate } from '@tinycld/core/shared/internal/lib/automation/template'
import { WEB_FORM_HOST_KEY } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import type { TriggerConfig } from '@tinycld/core/shared/lib/automation/types'
import type { FieldKind, FormField } from '@tinycld/core/shared/lib/forms/definition'

type Submission = Rec<'core/form_submissions'>

const FORM_SUBMITTED_TRIGGER = qualifyRef(CORE_PKG_SLUG, 'form-submitted')

/** A checklist and a table have no one value for a condition or a text, so they give no field. */
const TYPE_OF_KIND: Partial<Record<FieldKind, DynamicField['type']>> = {
    text: 'text',
    textarea: 'text',
    number: 'number',
    computed: 'number',
    toggle: 'boolean',
    date: 'date',
    select: 'select',
    file: 'text',
}

/** The title of a notification has a limit, and the names have none. */
const NAME_CHARACTERS = 100
const NOTICE_LIFE_MS = 24 * 60 * 60 * 1000
/** The most enabled rules of web forms that the check of a link reads. A `beforeCommit` hook has 100 ms. */
const MOST_RULES = 200

function webFormHost() {
    const host = formHost(WEB_FORM_HOST_KEY)
    if (host === undefined) throw new Error('forms: the host of web forms is not there')
    return host
}

const submissionFiles = (reader: ReadDb, id: string) => hostRecordFiles(reader, webFormHost(), id)

/** The names of the files of each file field. */
async function fileNames(reader: ReadDb, id: string, fields: readonly FormField[]) {
    const names = new Map<string, string[]>()
    if (!fields.some(({ kind }) => kind === 'file')) return names
    for (const { field, name } of await submissionFiles(reader, id)) {
        names.set(field, [...(names.get(field) ?? []), name])
    }
    return names
}

/** The answers as fields of a rule, by the definition that the form has now. */
export async function submissionFields(
    reader: ReadDb,
    { id, form, answers }: Pick<Submission, 'id' | 'form' | 'answers'>
): Promise<DynamicField[]> {
    const found = await reader.get('core/forms', form)
    const definition = found && storedDefinition(found.definition, webFormHost())
    // No empty list: a condition such as "does not contain" would then match each submission
    if (!definition) throw new Error('The definition of the form cannot be read.')
    const names = await fileNames(reader, id, definition.fields)
    const values = (answers ?? {}) as Record<string, unknown>
    return definition.fields.flatMap(field => {
        const { key, label, kind } = field
        const type = TYPE_OF_KIND[kind]
        if (type === undefined) return []
        const answer = Object.hasOwn(values, key) ? values[key] : null
        const value = kind === 'file' ? (names.get(key) ?? []).join(', ') : answer
        const options =
            field.kind === 'select' ? field.options.map(option => option.value) : undefined
        return { key, label, type, value, options }
    })
}

/** The form that a rule names. A rule with no form takes no submission. */
function formOfConfig(config: unknown): string | null {
    const { form } = (config ?? {}) as TriggerConfig
    return typeof form === 'string' && form !== '' ? form : null
}

function hasAnswerPlaceholder(text: string) {
    let found = false
    renderTemplate(text, key => {
        found ||= key.startsWith('fields.')
        return ''
    })
    return found
}

/** Whether a param that says who gets a message takes its value from an answer. */
function sendsToAnswer(actions: unknown) {
    const list = actions as { ref: string; params?: Record<string, unknown> }[]
    return list.some(({ ref, params }) =>
        recipientParams(ref).some(key => hasAnswerPlaceholder(String(params?.[key] ?? '')))
    )
}

/**
 * The name of a rule that is on and sends to an address of a visitor of this form, or null. A filter cannot look into
 * `trigger_config`, so it reads the rules of all forms. It refuses when it cannot read all of them.
 */
async function autoReplyRule(tx: Tx, form: string): Promise<string | null> {
    if ((await enabledFormRules(tx)) > MOST_RULES) {
        throw reject(
            'too_many_rules',
            `More than ${MOST_RULES} rules of web forms are on, so the server cannot check them. Turn some off first, or keep "Ask the browser to prove it is not a bot" (require_pow) on.`,
            { field: 'require_pow' }
        )
    }
    for await (const page of pagesOfFormRules(tx)) {
        const rule = page.find(
            ({ trigger_config, actions }) =>
                formOfConfig(trigger_config) === form && sendsToAnswer(actions)
        )
        if (rule !== undefined) return rule.name
    }
    return null
}

/** Each run of a submission holds its own copy of the answers, up to 1 MiB. */
const MOST_ON_FOR_FORM = 20
/** A rule can be large, so a check reads few at a time. */
const RULES_IN_PAGE = 25

const ON_FORM_RULES = { trigger_ref: { _eq: FORM_SUBMITTED_TRIGGER }, enabled: { _eq: true } }

/** The count of the enabled rules of all web forms. */
async function enabledFormRules(tx: Tx) {
    const [all] = await tx.aggregate('core/rules', {
        where: ON_FORM_RULES,
        measures: [{ fn: 'count', as: 'count' }],
    })
    return Number(all?.values.count ?? 0)
}

/** The enabled rules of all web forms, with what a check reads of them. */
async function* pagesOfFormRules(tx: Tx) {
    let after = ''
    while (true) {
        const page = await tx.find('core/rules', {
            where: { ...ON_FORM_RULES, id: { _gt: after } },
            orderBy: [{ field: 'id', direction: 'asc' }],
            limit: RULES_IN_PAGE,
            fields: ['name', 'trigger_config', 'actions'],
        })
        yield page
        const last = page.at(-1)
        if (last === undefined || page.length < RULES_IN_PAGE) return
        after = last.id
    }
}

/** Refuses a rule of a form that has its most rules on, not counting the rule itself. */
async function checkNumberOnForm(tx: Tx, id: unknown, form: string) {
    // With fewer for all forms together, no form is full
    if ((await enabledFormRules(tx)) < MOST_ON_FOR_FORM) return
    let others = 0
    for await (const page of pagesOfFormRules(tx)) {
        others += page.filter(
            rule => rule.id !== id && formOfConfig(rule.trigger_config) === form
        ).length
        if (others >= MOST_ON_FOR_FORM) break
    }
    if (others < MOST_ON_FOR_FORM) return
    const found = await tx.get('core/forms', form)
    throw reject(
        'too_many_form_rules',
        `"${shortName(found?.name ?? form)}" has ${MOST_ON_FOR_FORM} rules that are on. This is the present limit for one form. Turn one off first.`,
        { field: 'enabled' }
    )
}

// The checks run in `beforeCommit`, after the write of their own row. The server has one writer, which holds a
// transaction from its first write to its commit. So of two writes that do not fit together, the second one reads the
// row of the first one, and it is refused. A submission changes no rule, so no visitor meets these checks.

provideRuleCheck(async (rule: Row, tx) => {
    if (rule.trigger_ref !== FORM_SUBMITTED_TRIGGER) return
    const form = formOfConfig(rule.trigger_config)
    if (form === null) return
    await checkNumberOnForm(tx, rule.id, form)
    if (!sendsToAnswer(rule.actions)) return
    const [open] = await tx.find('core/form_publications', {
        where: { form: { _eq: form }, require_pow: { _eq: false } },
        fields: ['id'],
        limit: 1,
    })
    if (open === undefined) return
    throw reject(
        'unsafe_auto_reply',
        'This rule sends email to an address a visitor types into the form. Turn on "Ask the browser to prove it is not a bot" (require_pow) for the form first, or send to a fixed address.',
        { field: 'actions' }
    )
})

// Only a write that lets a link take submissions with no proof, so that a user can always turn a link off
hooks.beforeCommit('core/form_publications', async ({ changes, db: tx }) => {
    for (const { record, old } of changes) {
        if (record === null || record.require_pow) continue
        const isOpened = old === null || old.require_pow || (record.enabled && !old.enabled)
        if (!isOpened) continue
        const name = await autoReplyRule(tx, record.form)
        if (name === null) continue
        throw reject(
            'auto_reply_needs_pow',
            `The enabled rule "${name}" sends email to an address a visitor types into this form. Turn that rule off, or make it send to a fixed address, before you turn off "Ask the browser to prove it is not a bot" (require_pow).`,
            { field: 'require_pow' }
        )
    }
})

const shortName = (name: string) => Array.from(name).slice(0, NAME_CHARACTERS).join('')

/**
 * Tells the administrators that a destination failed, one time in 24 hours for each rule. The submissions of the form
 * show which ones did not arrive. The notice has no data of a visitor. A limit that stops an action is told too.
 */
async function onFormRun({ rule, record, failed, limitReached, runId }: RunOutcome) {
    if ((!failed && !limitReached) || record === null) return
    const form = await db.get('core/forms', String(record.form))
    if (form === null) return
    const mark = `forms.notice:${rule.id}`
    const [name, ofForm] = [shortName(rule.name), shortName(form.name)]
    const body = failed
        ? `${name} could not deliver a submission of ${ofForm}.`
        : `${name} did not deliver a submission of ${ofForm}: it reached its limit for one hour.`
    // In one transaction: the mark is there exactly when the notice is on its way. A job calls this, also in a loop,
    // and it can call it again for the same run, also at the same time
    await db.transaction(
        async () => {
            const since = Date.now()
            const isFirst = await kv.set(mark, since, { ttl: NOTICE_LIFE_MS, ifAbsent: true })
            if (!isFirst) return
            await notifyAdministrators(
                {
                    type: 'core.web_form.delivery_failed',
                    title: 'A web form destination failed',
                    body,
                    path: `/a/settings/forms/${form.id}`,
                    record: { collection: 'core/forms', id: form.id },
                },
                { key: `delivery:${rule.id}:${since}` }
            )
        },
        { key: `notice-${rule.id}-${runId}` }
    )
}

provideTriggerParts(FORM_SUBMITTED_TRIGGER, {
    wantsRule: (config, record) => record.form === formOfConfig(config),
    dryRunWhere: config => {
        const form = formOfConfig(config)
        return form === null ? null : { form: { _eq: form } }
    },
    fields: ({ db: reader, record }) => submissionFields(reader, record as unknown as Submission),
    async files(record, { db: reader }) {
        const files = await submissionFiles(reader, record.id)
        return files.map(({ field, name, fileId }) => ({ field, name, fileId }))
    },
    onRun: onFormRun,
})
