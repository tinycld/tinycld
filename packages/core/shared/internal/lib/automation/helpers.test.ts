import {
    ALL_OPS,
    humanizeFieldKey,
    NO_VALUE_OPS,
    OPERATORS_BY_TYPE,
    parseRef,
    qualifyRef,
} from '@tinycld/core/shared/internal/lib/automation/helpers'
import { describe, expect, it } from 'vitest'

describe('humanizeFieldKey', () => {
    it('replaces underscores and capitalizes the first letter only', () => {
        expect(humanizeFieldKey('has_attachments')).toBe('Has attachments')
        expect(humanizeFieldKey('subject')).toBe('Subject')
        expect(humanizeFieldKey('sender_email')).toBe('Sender email')
    })
})

describe('refs', () => {
    it('round-trips a qualified ref', () => {
        expect(qualifyRef('gizmos', 'message-received')).toBe('gizmos:message-received')
        expect(parseRef('gizmos:message-received')).toEqual({
            pkg: 'gizmos',
            id: 'message-received',
        })
    })

    it('throws on a malformed ref', () => {
        expect(() => parseRef('no-colon')).toThrow(/malformed automation ref/)
    })
})

describe('operator sets', () => {
    it('covers every field type', () => {
        expect(Object.keys(OPERATORS_BY_TYPE).sort()).toEqual([
            'boolean',
            'date',
            'number',
            'relation',
            'select',
            'text',
        ])
    })

    it('ALL_OPS is the deduplicated union of every type operator set', () => {
        const unique = [...new Set(Object.values(OPERATORS_BY_TYPE).flat())]
        expect([...ALL_OPS].sort()).toEqual(unique.sort())
        expect(new Set(ALL_OPS).size).toBe(ALL_OPS.length)
    })

    it('value-less operators are exactly the is_true/is_false/is_empty set', () => {
        expect([...NO_VALUE_OPS].sort()).toEqual(['is_empty', 'is_false', 'is_true'])
    })
})
