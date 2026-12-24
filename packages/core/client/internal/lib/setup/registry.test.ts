import {
    paramToStepId,
    setupStepEntries,
    stepIdToParam,
} from '@tinycld/core/client/internal/lib/setup/registry'
import { CORE_STEP_IDS } from '@tinycld/core/client/internal/lib/setup/step-ids'
import { describe, expect, it } from 'vitest'

describe('step URL params', () => {
    it('round-trips ids through a URL-safe param', () => {
        expect(stepIdToParam('widgets:web-address')).toBe('widgets.web-address')
        expect(paramToStepId('widgets.web-address')).toBe('widgets:web-address')
    })
})

describe('the steps of core', () => {
    it('are of core, each with an id that a spec knows', () => {
        const known: string[] = Object.values(CORE_STEP_IDS)
        for (const step of setupStepEntries) {
            expect(step.package).toBe('core')
            expect(known).toContain(step.id)
        }
    })
})
