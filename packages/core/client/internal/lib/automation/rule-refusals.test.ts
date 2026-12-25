import { FerrobaseError } from '@ferrobase/client'
import { emptyDraft, type RuleDraft } from '@tinycld/core/client/internal/lib/automation/draft'
import {
    formToOfferProof,
    placeInDraft,
    ruleSaveErrors,
} from '@tinycld/core/client/internal/lib/automation/rule-refusals'
import { UNKNOWN_OUTCOME_MESSAGE } from '@tinycld/core/client/lib/errors'
import { expect, test, vi } from 'vitest'

const condition = (uid: string) => ({ uid, field: 'name', op: 'contains', value: uid })
const group = (uid: string, ...conditions: string[]) => ({
    uid,
    match: 'all' as const,
    conditions: conditions.map(condition),
})
const action = (uid: string) => ({ uid, ref: 'gadgets:stub', params: {} })

const sent: RuleDraft = {
    ...emptyDraft('personal'),
    conditions: { match: 'all', groups: [group('g1', 'c1'), group('g2', 'c2', 'c3')] },
    actions: [action('a1'), action('a2')],
}
/** The user removed the first group and moved the second action up during the save. */
const now: RuleDraft = {
    ...sent,
    conditions: { match: 'all', groups: [group('g2', 'c2', 'c3')] },
    actions: [action('a2'), action('a1')],
}

test.each([
    ['name', 'name'],
    ['trigger_ref', 'trigger'],
    ['trigger_config.cron', 'triggerConfig.cron'],
    ['conditions.groups', 'conditions'],
    ['conditions.groups.1.conditions.1.value', 'conditions.groups.0.conditions.1.value'],
    ['conditions.groups.0.conditions.0.op', null],
    ['actions.1.params.url', 'actions.0.params.url'],
    ['actions.0.ref', 'actions.1'],
    ['actions.7.ref', null],
    ['scope', null],
    ['actions', null],
])('the refusal at %s goes to %s', (field, place) => {
    expect(placeInDraft(field, sent, now)).toBe(place)
})

function errorsOf(error: Error) {
    const setError = vi.fn()
    ruleSaveErrors({ setError, getValues: () => now })(error, sent)
    return setError.mock.calls.map(([place, { message }]) => [place, message])
}

test('a refusal with a place has the text of the server there', () => {
    const refusal = new FerrobaseError('rejected', 'Enter a web address.', undefined, {
        field: 'actions.1.params.url',
        reason: 'invalid_url',
    })
    expect(errorsOf(refusal)).toEqual([['actions.0.params.url', 'Enter a web address.']])
})

test('another refusal goes to the top, and a text for a developer becomes one for the user', () => {
    const fixed = new FerrobaseError('rejected', 'A rule stays personal.', undefined, {
        field: 'actions.9.uid',
        reason: 'duplicate_uid',
    })
    expect(errorsOf(fixed)).toEqual([['root', 'A rule stays personal.']])
    expect(errorsOf(new FerrobaseError('rule_denied', 'update rule of core/rules'))).toEqual([
        ['root', 'You cannot change this rule.'],
    ])
    expect(errorsOf(new FerrobaseError('unknown_outcome', 'the write timed out'))).toEqual([
        ['root', UNKNOWN_OUTCOME_MESSAGE],
    ])
    expect(errorsOf(new FerrobaseError('conflict', 'a row with this id exists'))).toEqual([
        ['root', 'The rule was not saved. Try again.'],
    ])
    expect(errorsOf(new FerrobaseError('offline', 'no socket'))).toEqual([
        ['root', "Your change wasn't saved: the server could not be reached."],
    ])
})

test('the proof of work is offered only for the form that was refused', () => {
    expect(formToOfferProof('a', 'a')).toBe('a')
    expect(formToOfferProof('a', 'b')).toBeNull()
    expect(formToOfferProof('a', undefined)).toBeNull()
    expect(formToOfferProof(null, 'a')).toBeNull()
})
