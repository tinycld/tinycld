import {
    changeBody,
    findTrigger,
    insertMention,
    shownTextOf,
} from '@tinycld/core/client/internal/lib/comments/mention-edit'
import { parseMentions } from '@tinycld/core/shared/lib/comments'
import { describe, expect, test } from 'vitest'

const ANN = '[[@ann|Ann Lee]]'
const BO = '[[@bo|Bo]]'

/** One change of the text on the screen. `|` is the caret before it, and two of them are a selection. */
function edit(body: string, marked: string, next: string) {
    const start = marked.indexOf('|')
    const end = marked.includes('|', start + 1) ? marked.lastIndexOf('|') - 1 : start
    expect(marked.replaceAll('|', '')).toBe(shownTextOf(body))
    return changeBody(body, { start, end }, next)
}

describe('the text on the screen', () => {
    test('has the names in place of the tokens', () => {
        expect(shownTextOf(`Hi ${ANN}, ${BO}!`)).toBe('Hi @Ann Lee, @Bo!')
        expect(shownTextOf('Hi [[@gone]]')).toBe('Hi @someone')
        expect(shownTextOf('[[@x|A%5D%7CB]]')).toBe('@A]|B')
    })

    test('has no marks that turn the direction of a name', () => {
        expect(shownTextOf('[[@x|\u202eeoZ\u2066 A\u202c]]')).toBe('@eoZ A')
    })
})

describe('a change of the text', () => {
    test('beside a mention keeps it', () => {
        expect(edit(ANN, '@Ann Lee|', '@Ann Lee!')).toEqual({ body: `${ANN}!`, caret: 9 })
        expect(edit(ANN, '|@Ann Lee', 'x@Ann Lee')).toEqual({ body: `x${ANN}`, caret: 1 })
        expect(edit(`${ANN} ${BO}`, '@Ann Lee| @Bo', '@Ann Lee, @Bo').body).toBe(`${ANN}, ${BO}`)
    })

    test('the same character before a mention belongs to the text', () => {
        expect(edit(`a${BO}`, 'a|@Bo', 'a@@Bo')).toEqual({ body: `a@${BO}`, caret: 2 })
    })

    test('a delete in a mention takes the whole mention', () => {
        expect(edit(`Hi ${ANN} ok`, 'Hi @Ann Lee| ok', 'Hi @Ann Le ok')).toEqual({
            body: 'Hi  ok',
            caret: 3,
        })
        expect(edit(`Hi ${ANN}`, 'Hi |@Ann Lee', 'Hi Ann Lee')).toEqual({ body: 'Hi ', caret: 3 })
    })

    test('typed text in a mention makes plain text of it', () => {
        expect(edit(ANN, '@Ann| Lee', '@Anna Lee')).toEqual({ body: '@Anna Lee', caret: 5 })
    })

    test('a replaced selection takes the mentions in it', () => {
        expect(edit(`Hi ${ANN} and ${BO}`, 'Hi |@Ann Lee and| @Bo', 'Hi x @Bo')).toEqual({
            body: `Hi x ${BO}`,
            caret: 4,
        })
        expect(edit(`${ANN}${BO}`, '|@Ann Lee@Bo|', '')).toEqual({ body: '', caret: 0 })
    })

    test('a word that the keyboard corrects before the caret', () => {
        expect(edit(`teh ${BO}`, 'teh| @Bo', 'the @Bo')).toEqual({ body: `the ${BO}`, caret: 3 })
    })

    test('a token that somebody types or pastes is plain text', () => {
        expect(edit('', '|', `Hi ${ANN} [[@bo]]`)).toEqual({
            body: 'Hi @Ann Lee @someone',
            caret: 20,
        })
        // The last character makes the token
        expect(edit('[[@bo]', '[[@bo]|', '[[@bo]]').body).toBe('@someone')
        expect(edit(`[[@x${BO}`, '[[@x|@Bo', '[[@x]]@Bo').body).toBe(`@someone${BO}`)
    })

    test('a token in the name of a pasted token is plain text too', () => {
        expect(edit('', '|', '[[@x|%5B%5B@bob%5D%5D]]').body).toBe('@@someone')
        const encoded = '[[@x|%255B%255B@y%7C%255B%255B@bob%255D%255D%255D%255D]]'
        const nested = `${'[[@a|'.repeat(50)}${']]'.repeat(50)}`
        for (const text of [encoded, nested]) {
            expect(parseMentions(edit('', '|', text).body)).toEqual([])
        }
    })
})

describe('the search after @', () => {
    const queryAt = (body: string, caret = shownTextOf(body).length) =>
        findTrigger(body, caret)?.query

    test('is the text between @ and the caret', () => {
        expect(findTrigger('hey @bob', 8)).toEqual({ from: 4, to: 8, query: 'bob' })
        expect(queryAt('hey @bob', 6)).toBe('b')
        expect(queryAt('@')).toBe('')
        expect(queryAt('(@bo')).toBe('bo')
        expect(queryAt('one\n@bo')).toBe('bo')
    })

    test('does not start in an email address or after a space', () => {
        expect(queryAt('mail ann@example.com')).toBeUndefined()
        expect(queryAt('@ann ')).toBeUndefined()
        expect(queryAt('')).toBeUndefined()
        expect(findTrigger('@ann', 99)).toBeNull()
    })

    test('does not start in a mention', () => {
        expect(queryAt(BO)).toBeUndefined()
        expect(queryAt(BO, 2)).toBeUndefined()
        expect(queryAt(`${BO} @li`)).toBe('li')
    })
})

describe('the choice of a person', () => {
    const person = { userId: 'ann', displayName: 'Ann Lee' }

    test('takes the place of the typed text, with one space after it', () => {
        const trigger = { from: 3, to: 6, query: 'an' }
        expect(insertMention('Hi @an', trigger, person)).toEqual({ body: `Hi ${ANN} `, caret: 12 })
        expect(insertMention('Hi @an ok', trigger, person)).toEqual({
            body: `Hi ${ANN} ok`,
            caret: 12,
        })
    })

    test('keeps the other mentions', () => {
        const trigger = { from: 4, to: 5, query: '' }
        expect(insertMention(`${BO} @, ${BO}`, trigger, person).body).toBe(`${BO} ${ANN} , ${BO}`)
    })
})
