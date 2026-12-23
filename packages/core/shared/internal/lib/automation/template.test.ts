import { renderTemplate } from '@tinycld/core/shared/internal/lib/automation/template'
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

    it('escapes each value for markdown, and not the text of the rule', () => {
        const image = () => '![x](http://a)'
        expect(renderTemplate('{{ name }}', image, { markdown: true })).toBe(
            '\\!\\[x\\]\\(http\\://a\\)'
        )
        expect(renderTemplate('**{{ name }}**', () => '*b*', { markdown: true })).toBe(
            '**\\*b\\***'
        )
        expect(renderTemplate('{{ name }}', image)).toBe('![x](http://a)')
    })

    // A card description is markdown already: escaping would show its marks as characters
    it('copies a field that holds markdown', () => {
        const body = new Map([
            ['body', '**Steps:**\n- one'],
            ['fields.answer', '*b*'],
        ])
        const result = renderTemplate('{{body}} / {{fields.answer}}', key => body.get(key) ?? '', {
            markdown: true,
            isMarkdownField: key => key === 'body',
        })
        expect(result).toBe('**Steps:**\n- one / \\*b\\*')
    })

    // Such a value is what a person typed into a form
    it('escapes a `fields.` value also when the caller says it holds markdown', () => {
        const result = renderTemplate('{{fields.answer}}', () => '*b*', {
            markdown: true,
            isMarkdownField: () => true,
        })
        expect(result).toBe('\\*b\\*')
    })

    it('reads a long text with many open marks in time', () => {
        const text = `{{${' '.repeat(50)}a`.repeat(5000)
        expect(renderTemplate(text, valueFor)).toBe(text)
    })
})
