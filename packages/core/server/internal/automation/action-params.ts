// The params of an action: from the text of the rule to what the action gets.

import type { Address } from 'ferrobase:server'
import { ownValue, targetOf } from '@tinycld/core/server/internal/automation/checks'
import type { findAction } from '@tinycld/core/server/internal/automation/entries'
import {
    type fieldValues,
    markdownFields,
} from '@tinycld/core/server/internal/automation/field-values'
import type { ActionContext, Row } from '@tinycld/core/server/internal/automation/parts'
import {
    escapeForMarkdown,
    renderTemplate,
} from '@tinycld/core/shared/internal/lib/automation/template'
import type { ParamDef } from '@tinycld/core/shared/lib/automation/types'

export type FoundAction = NonNullable<ReturnType<typeof findAction>>
export type Escapes = Readonly<Record<string, (value: string) => string>>
type FieldValues = ReturnType<typeof fieldValues>

/**
 * A value as one part of the path, the query or the fragment of an address. It does not escape a dot, and a part that is
 * `.` or `..` changes the path: the action must check that.
 */
export const escapedForUrl = (value: string) => encodeURIComponent(value.toWellFormed())

async function rendered(
    text: string,
    param: ParamDef,
    values: FieldValues,
    isMarkdownField: (key: string) => boolean,
    escapeValue?: (value: string) => string
) {
    // A name is a read of the database, and `renderTemplate` cannot wait
    const uses = new Map<string, number>()
    renderTemplate(text, key => {
        uses.set(key, (uses.get(key) ?? 0) + 1)
        return ''
    })
    const isMarkdown = 'markdown' in param && param.markdown === true
    const texts = new Map<string, string>()
    for (const [key, copies] of uses) {
        const makeSafe =
            escapeValue ?? (isMarkdown ? escapeForMarkdown(key, isMarkdownField) : undefined)
        // No server takes an address with a long text
        const use = { copies, makeSafe, hasFull: !escapeValue }
        texts.set(key, await values.text(key, use))
    }
    return renderTemplate(text, key => texts.get(key) ?? '')
}

/** The declared params that the rule gives. `secret` is the value of the secret param. */
export async function filledParams(
    { entry, action }: FoundAction,
    given: Readonly<Record<string, unknown>>,
    {
        triggerRef,
        values,
        secret,
        escapes,
    }: { triggerRef: string; values: FieldValues; secret: string | null; escapes?: Escapes }
): Promise<Record<string, string>> {
    const ofMarkdown = markdownFields(triggerRef)
    const isMarkdown = (key: string) => ofMarkdown.has(key)
    const params: Record<string, string> = {}
    for (const param of action.params ?? []) {
        const value = ownValue(given, param.key)
        if (value === undefined) continue
        const text = String(value)
        if ('secret' in param && param.secret) params[param.key] = secret ?? ''
        // The id is as the user picked it: else a value of the trigger record could choose another record
        else if (targetOf(entry.parts.schema, action, param) !== undefined) params[param.key] = text
        else {
            const escapeValue = ownValue(escapes, param.key)
            params[param.key] = await rendered(text, param, values, isMarkdown, escapeValue)
        }
    }
    return params
}

/** The rule may not use a record that it names. `cause` is the error of the function of a package. */
export class RecordRefused extends Error {}

/** The action has nothing to do. The run shows the message, and it is no failure. */
export class SkippedAction extends Error {}

/** A limit of sends stopped the action. */
export class LimitReached extends SkippedAction {}

/**
 * Another server refused the action, and a value of the record can be the cause. The history has the error, and it does
 * not count as a failure of the rule.
 */
export class AnswerToValue extends Error {}

/**
 * Whether the run puts a value of the record in the text of the rule. A placeholder that names no field of the run gets
 * no value, so it is a fault of the rule.
 */
export function hasValue(template: unknown, fields: readonly { key: string }[] | null) {
    const keys = new Set(fields?.map(({ key }) => key))
    let found = false
    renderTemplate(String(template ?? ''), key => {
        found ||= keys.has(key)
        return ''
    })
    return found
}

/**
 * The error of a check of a filled param. A public form lets a visitor choose the values, and a visitor must not turn a
 * rule off: so with a value in the text, the action is skipped.
 */
export const refusedParam = (isOfValue: boolean, message: string) =>
    isOfValue ? new SkippedAction(message) : new Error(message)

/**
 * Checks each record that a param names. It gives one error for each reason: another one would tell the owner of the
 * rule that a record exists.
 */
export async function checkRecords(
    { entry, action }: FoundAction,
    ctx: ActionContext
): Promise<void> {
    const mayUseRecord = ownValue(entry.parts.actions, action.id)?.mayUseRecord
    for (const param of action.params ?? []) {
        const target = targetOf(entry.parts.schema, action, param)
        if (target === undefined) continue
        const mayUse = ownValue(mayUseRecord, param.key)
        const id = ctx.params[param.key]
        if (!id || mayUse === undefined) throw new RecordRefused()
        const record: Row | null = await ctx.db.get(target as Address, id)
        if (record === null) throw new RecordRefused()
        const match = ('relationMatch' in param && param.relationMatch) || {}
        for (const [key, want] of Object.entries(match)) {
            if (String(record[key] ?? '') !== String(want)) throw new RecordRefused()
        }
        let isAllowed: boolean
        try {
            isAllowed = await mayUse(id, ctx)
        } catch (cause) {
            throw new RecordRefused(undefined, { cause })
        }
        if (!isAllowed) throw new RecordRefused()
    }
}
