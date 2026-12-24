import {
    keepProgress,
    parseWizardState,
    type WizardState,
} from '@tinycld/core/shared/internal/lib/setup-wizard'
import { describe, expect, it } from 'vitest'

const state = (patch: Partial<WizardState> = {}): WizardState => ({
    startedAt: 'start',
    acknowledged: [],
    skipped: [],
    ...patch,
})

const UNREADABLE = [undefined, null, 'text', 5, [], { acknowledged: [] }]

describe('parseWizardState', () => {
    it('returns null for a missing or corrupt value', () => {
        for (const value of UNREADABLE) expect(parseWizardState(value)).toBeNull()
        expect(parseWizardState({ ...state(), skipped: 'core:email' })).toBeNull()
    })
    it('parses a valid value', () => {
        const value = state({ skipped: ['core:email'], completedAt: 'end' })
        expect(parseWizardState(value)).toEqual(value)
    })
})

describe('keepProgress', () => {
    it('keeps the first end', () => {
        const ended = state({ completedAt: 'first' })
        expect(keepProgress(ended, state({ skipped: ['core:team'] }))).toEqual(
            state({ skipped: ['core:team'], completedAt: 'first' })
        )
        expect(keepProgress(ended, state({ completedAt: 'second' }))).toEqual(ended)
        expect(keepProgress(state(), ended)).toEqual(ended)
    })
    it('joins the acknowledged steps', () => {
        const kept = keepProgress(
            state({ acknowledged: ['core:apps', 'shop:plan'] }),
            state({ acknowledged: ['core:apps', 'core:team'] })
        )
        expect(kept).toEqual(state({ acknowledged: ['core:apps', 'shop:plan', 'core:team'] }))
    })
    it('takes the skipped steps as they were sent, because Continue removes one', () => {
        expect(keepProgress(state({ skipped: ['core:team'] }), state())).toEqual(state())
    })
    it('gives a value with no key for an end that is not there', () => {
        expect(Object.keys(keepProgress(state(), state()) as object)).not.toContain('completedAt')
    })
    it('never throws for a value that it cannot read, and does not lose an end for one', () => {
        for (const value of UNREADABLE) {
            expect(keepProgress(value, state())).toEqual(state())
            expect(keepProgress(state(), value)).toEqual(value)
            const ended = state({ completedAt: 'end' })
            expect(keepProgress(ended, value)).toEqual(ended)
        }
    })
})
