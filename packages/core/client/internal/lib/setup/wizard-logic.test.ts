import {
    completeWizard,
    continueStep,
    newWizardState,
    parseWizardState,
    type StepStatus,
    shouldOpenWizard,
    skipStep,
    summarizeWizard,
    type WizardState,
} from '@tinycld/core/client/internal/lib/setup/wizard-logic'
import { describe, expect, it } from 'vitest'

const state = (patch: Partial<WizardState> = {}): WizardState => ({
    startedAt: '2026-09-25T00:00:00Z',
    acknowledged: [],
    skipped: [],
    ...patch,
})
const step = (id: string, patch: Partial<StepStatus> = {}): StepStatus => ({
    id,
    label: id,
    isVisible: true,
    isDone: false,
    ...patch,
})

describe('parseWizardState', () => {
    it('returns null for a missing or corrupt value', () => {
        for (const value of [undefined, null, 'text', 5, [], { acknowledged: [] }]) {
            expect(parseWizardState(value)).toBeNull()
        }
        expect(parseWizardState({ ...state(), skipped: 'core:email' })).toBeNull()
    })
    it('parses a valid value', () => {
        const value = state({ skipped: ['core:email'], completedAt: '2026-09-26T00:00:00Z' })
        expect(parseWizardState(value)).toEqual(value)
    })
})

describe('summarizeWizard', () => {
    it('resumes at the first visible step that is neither done nor skipped', () => {
        const summary = summarizeWizard(
            [
                step('core:workspace', { isDone: true }),
                step('core:apps', { isDone: null }),
                step('core:email', { isVisible: false }),
                step('core:team'),
            ],
            state({ skipped: ['core:apps'] })
        )
        expect(summary.nextStepId).toBe('core:team')
        expect(summary.steps.map(s => s.phase)).toEqual(['done', 'skipped', 'todo'])
        expect(summary.total).toBe(3)
        expect(summary.doneCount).toBe(1)
    })
    it('treats an acknowledged step without derived state as done', () => {
        const summary = summarizeWizard(
            [step('core:apps', { isDone: null })],
            state({ acknowledged: ['core:apps'] })
        )
        expect(summary.nextStepId).toBeNull()
    })
    it('is not settled while a visible step is loading', () => {
        expect(summarizeWizard([step('a:b', { isDone: undefined })], state()).isSettled).toBe(false)
    })
    // Resuming before a step knows whether it shows would skip past it.
    it('is not settled while a step does not yet know if it shows', () => {
        const summary = summarizeWizard(
            [step('a:b', { isVisible: undefined }), step('a:c')],
            state()
        )
        expect(summary.isSettled).toBe(false)
        expect(summary.steps.map(s => s.id)).toEqual(['a:c'])
    })
})

describe('shouldOpenWizard', () => {
    const base = {
        role: 'owner',
        state: null,
        hasRow: false,
        hasBranding: false,
        isSettled: true,
    } as const
    const started = { ...base, hasRow: true, hasBranding: true, state: state() }

    it('opens on a new server, and not on one that a seed made', () => {
        expect(shouldOpenWizard(base)).toBe(true)
        expect(shouldOpenWizard({ ...base, hasBranding: true })).toBe(false)
    })
    it('opens again when the owner left in the middle', () => {
        expect(shouldOpenWizard(started)).toBe(true)
        expect(shouldOpenWizard({ ...started, hasBranding: false })).toBe(true)
    })
    it('stays closed after the end', () => {
        expect(shouldOpenWizard({ ...started, state: state({ completedAt: 'x' }) })).toBe(false)
    })
    it('stays closed with a row that cannot be read', () => {
        expect(shouldOpenWizard({ ...base, hasRow: true })).toBe(false)
    })
    it('opens for an admin, who may write the row, and for nobody below', () => {
        expect(shouldOpenWizard({ ...started, role: 'admin' })).toBe(true)
        for (const role of ['member', 'guest', null]) {
            expect(shouldOpenWizard({ ...base, role })).toBe(false)
            expect(shouldOpenWizard({ ...started, role })).toBe(false)
        }
    })
    it('stays closed until all of it is known', () => {
        expect(shouldOpenWizard({ ...base, isSettled: false })).toBe(false)
        expect(shouldOpenWizard({ ...started, isSettled: false })).toBe(false)
    })
})

describe('completeWizard', () => {
    it('keeps the first end', () => {
        const once = completeWizard(newWizardState('start'), 'first')
        expect(once).toEqual({
            startedAt: 'start',
            acknowledged: [],
            skipped: [],
            completedAt: 'first',
        })
        expect(completeWizard(once, 'second')).toEqual(once)
    })
    // A tab that is behind still shows a step
    it('stays complete after each other action', () => {
        const completed = state({ completedAt: 'x' })
        for (const isDone of [true, false, null]) {
            expect(continueStep(completed, step('widgets:intro', { isDone }))).toMatchObject({
                completedAt: 'x',
            })
        }
        expect(skipStep(completed, 'widgets:intro')).toMatchObject({ completedAt: 'x' })
    })
})

describe('continueStep', () => {
    it('records a step whose derived state is not done as skipped', () => {
        const next = continueStep(state(), step('widgets:address', { isDone: false }))
        expect(next.skipped).toEqual(['widgets:address'])
        expect(next.acknowledged).toEqual([])
    })
    it('moves resume past a not-done step, exactly as Skip does', () => {
        const statuses = [step('widgets:address'), step('widgets:inbox')]
        const continued = summarizeWizard(statuses, continueStep(state(), statuses[0]))
        const skipped = summarizeWizard(statuses, skipStep(state(), 'widgets:address'))
        expect(continued.nextStepId).toBe('widgets:inbox')
        expect(continued.steps).toEqual(skipped.steps)
        expect(continued.steps[0].phase).toBe('skipped')
    })
    it('records a step whose derived state is still loading as skipped', () => {
        const next = continueStep(state(), step('widgets:address', { isDone: undefined }))
        expect(next.skipped).toEqual(['widgets:address'])
    })
    it('keeps an earlier skip of a step that is still not done', () => {
        const next = continueStep(
            state({ skipped: ['widgets:address'] }),
            step('widgets:address', { isDone: false })
        )
        expect(next.skipped).toEqual(['widgets:address'])
    })
    it('acknowledges a step with no derived state and clears its skip', () => {
        const next = continueStep(
            state({ skipped: ['widgets:intro'] }),
            step('widgets:intro', { isDone: null })
        )
        expect(next.acknowledged).toEqual(['widgets:intro'])
        expect(next.skipped).toEqual([])
    })
    it('acknowledges a done step and clears its skip', () => {
        const next = continueStep(
            state({ skipped: ['widgets:address'] }),
            step('widgets:address', { isDone: true })
        )
        expect(next.acknowledged).toEqual(['widgets:address'])
        expect(next.skipped).toEqual([])
    })
    it('does not add an id twice', () => {
        const once = continueStep(state(), step('widgets:intro', { isDone: null }))
        expect(continueStep(once, step('widgets:intro', { isDone: null })).acknowledged).toEqual([
            'widgets:intro',
        ])
        expect(skipStep(skipStep(state(), 'widgets:a'), 'widgets:a').skipped).toEqual(['widgets:a'])
    })
})
