import {
    escapeForMarkdown,
    renderTemplate,
} from '@tinycld/core/shared/internal/lib/automation/template'
import { describe, expect, it } from 'vitest'

const values = new Map([
    ['name', 'Ada'],
    ['subject', 'Invoice #42 attached'],
    ['sender', 'billing@ACME.com'],
    ['fields.email', 'a@b.example'],
])
// The caller gives '' for each field that a rule cannot read
const valueFor = (key: string) => values.get(key) ?? ''

describe('renderTemplate', () => {
    it.each([
        ['Hi {{ name }} {{ secret }}', 'Hi Ada '],
        ['Re: {{subject}}', 'Re: Invoice #42 attached'],
        ['{{ subject }} from {{sender}}', 'Invoice #42 attached from billing@ACME.com'],
        ['{{\t\nname\r\f}}', 'Ada'],
        ['{{{name}}}', '{Ada}'],
        ['{{nonexistent}}', ''],
        ['no placeholders', 'no placeholders'],
        ['{{subject', '{{subject'],
        ['{{fields.email}}', 'a@b.example'],
        ['{{fields.gone}}', ''],
        ['{{other.email}}', '{{other.email}}'],
        ['{{ first name }}', '{{ first name }}'],
        ['{{}}', '{{}}'],
    ])('renders %j as %j', (text, result) => {
        expect(renderTemplate(text, valueFor)).toBe(result)
    })

    it('asks only for the keys of the text', () => {
        const asked: string[] = []
        renderTemplate('{{a}} {{ fields.b }} c', key => {
            asked.push(key)
            return ''
        })
        expect(asked).toEqual(['a', 'fields.b'])
    })

    it('copies a value that looks like a placeholder or a replacement pattern', () => {
        expect(renderTemplate('{{x}}', () => "{{name}} $& $1 $'")).toBe("{{name}} $& $1 $'")
    })

    it('reads a long text with many open marks in time', () => {
        const text = `{{${' '.repeat(50)}a`.repeat(5000)
        expect(renderTemplate(text, valueFor)).toBe(text)
    })
})

describe('escapeForMarkdown', () => {
    const escaped = (key: string, value: string, isMarkdownField = (_key: string) => false) =>
        escapeForMarkdown(key, isMarkdownField)?.(value) ?? value

    it('makes a value read as the text it is', () => {
        expect(escaped('name', '![x](http://a)')).toBe('\\!\\[x\\]\\(http\\://a\\)')
    })

    // A card description is markdown already: escaping would show its marks as characters
    it('copies a field that holds markdown', () => {
        expect(escaped('body', '**Steps:**\n- one', key => key === 'body')).toBe(
            '**Steps:**\n- one'
        )
    })

    // Such a value is what a person typed into a form
    it('escapes a `fields.` value also when the caller says it holds markdown', () => {
        expect(escaped('fields.answer', '*b*', () => true)).toBe('\\*b\\*')
    })
})
