import { FerrobaseError } from '@ferrobase/client'
import { reportRenderError } from '@tinycld/core/client/internal/lib/render-error'
import { log } from '@tinycld/core/client/lib/logger'
import { afterEach, expect, test, vi } from 'vitest'

vi.mock('one', () => ({
    isChunkLoadError: ({ message }: Error) =>
        message.startsWith('Failed to fetch dynamically imported module'),
}))

afterEach(() => vi.restoreAllMocks())

test('the log gets the error of a page itself, with its stack', () => {
    const error = vi.spyOn(log, 'error').mockImplementation(() => {})
    const defect = new TypeError('boom')
    reportRenderError(defect)
    expect(error).toHaveBeenCalledExactlyOnceWith('core.error-boundary', defect, undefined)
})

test('the log does not get the text of a refusal of the server', () => {
    const error = vi.spyOn(log, 'error').mockImplementation(() => {})
    reportRenderError(new FerrobaseError('rejected', 'Ada is on leave'))
    expect(error).toHaveBeenCalledOnce()
    const [context, logged] = error.mock.calls[0] ?? []
    expect(context).toBe('core.error-boundary')
    expect(String(logged)).toContain('the request failed (rejected)')
    expect(String(logged)).not.toContain('Ada')
})

test('a file that is gone from the server is a warning', () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    const text = 'Failed to fetch dynamically imported module: https://x.test/assets/a.js'
    reportRenderError(new TypeError(text))
    expect(warn).toHaveBeenCalledExactlyOnceWith('core.error-boundary', text)
})
