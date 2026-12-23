import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const updates = vi.hoisted(() => ({ isEnabled: true, isEmbeddedLaunch: false }))
vi.mock('one', () => ({ One: { Updates: updates } }))

/** The module of a new launch of the app. */
const launch = () => import('@tinycld/core/client/internal/lib/launch-rollback')

beforeEach(() => vi.resetModules())
afterEach(() => Object.assign(updates, { isEnabled: true, isEmbeddedLaunch: false }))

test('an update that never drew the app can go back', async () => {
    expect((await launch()).canRollBack()).toBe(true)
})

test('an update that drew the app one time stays', async () => {
    const { canRollBack, noteFirstCommit } = await launch()
    noteFirstCommit()
    expect(canRollBack()).toBe(false)
})

test('the version of the store has nothing to go back to', async () => {
    updates.isEmbeddedLaunch = true
    expect((await launch()).canRollBack()).toBe(false)
})

test('an app with no updates cannot go back', async () => {
    updates.isEnabled = false
    expect((await launch()).canRollBack()).toBe(false)
})
