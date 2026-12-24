// @vitest-environment happy-dom
import { Linking } from 'react-native'
import { expect, test, vi } from 'vitest'
import { untilPasses } from '../../../../../../../tests/until-passes'
import { followLink } from './open-link'

test('a permitted address opens outside the app, and no other', () => {
    const open = vi.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
    expect(followLink('https://example.com/a')).toBe(false)
    expect(followLink('otherapp://pay')).toBe(false)
    expect(followLink('about:blank')).toBe(true)
    expect(open.mock.calls).toEqual([['https://example.com/a']])
})

test('the address is not in the log when it does not open', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const url = 'https://example.com/secret'
    vi.spyOn(Linking, 'openURL').mockRejectedValue(new Error(`Unable to open URL: ${url}`))
    followLink(url)
    await untilPasses(() => expect(warned).toHaveBeenCalledOnce())
    expect(warned.mock.calls.flat().map(String).join(' ')).not.toContain('secret')
})
