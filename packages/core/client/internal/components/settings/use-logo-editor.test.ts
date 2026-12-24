// @vitest-environment happy-dom
import { withinLogoLimit } from '@tinycld/core/client/internal/components/settings/use-logo-editor'
import type { PreparedAvatarImage } from '@tinycld/core/client/lib/avatar-upload'
import { expect, test, vi } from 'vitest'

// No browser writes a logo of this size, so a browser test cannot reach the limit
const logoOf = (bytes: number) => {
    const release = vi.fn()
    const logo: PreparedAvatarImage = {
        uri: 'blob:logo',
        type: 'image/png',
        asFile: name => new File([new Uint8Array(bytes)], name, { type: 'image/png' }),
        release,
    }
    return { logo, release }
}

const LIMIT = 2 * 1024 * 1024

test('a logo at the limit goes on, and so does a cancel', () => {
    const { logo, release } = logoOf(LIMIT)
    expect(withinLogoLimit(logo)).toBe(logo)
    expect(withinLogoLimit(null)).toBeNull()
    expect(release).not.toHaveBeenCalled()
})

test('a logo above the limit is released, and the user gets a reason', () => {
    const { logo, release } = logoOf(LIMIT + 1)
    expect(() => withinLogoLimit(logo)).toThrow('This logo is larger than 2 MB')
    expect(release).toHaveBeenCalledOnce()
})
