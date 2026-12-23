import { beforeEach, expect, test, vi } from 'vitest'

const { running, info } = vi.hoisted(() => ({
    running: { updateId: '' },
    info: { build: null as string | null },
}))
vi.mock('@ferrobase/client/updates', () => ({ running }))
vi.mock('one', () => ({ One: { AppInfo: info } }))

const launch = () => import('@tinycld/core/client/internal/lib/app-binary')

beforeEach(() => vi.resetModules())

test('the native app names its bundle and the build of its binary', async () => {
    running.updateId = 'bundle-1'
    info.build = '42'
    expect((await launch()).appBinary()).toEqual({ bundle: 'bundle-1', build: '42' })
})

test('a debug app has no bundle, and a build that is not known is null', async () => {
    running.updateId = ''
    info.build = null
    expect((await launch()).appBinary()).toEqual({ bundle: null, build: null })
})
