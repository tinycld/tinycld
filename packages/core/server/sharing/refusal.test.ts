import { ShareLinkError } from '@tinycld/core/server/internal/sharing/share-link-error'
import { shareRefusal } from '@tinycld/core/server/sharing/refusal'
import { expect, test } from 'vitest'

test.each([
    ['invalid_token', 401],
    ['link_not_found', 404],
    ['link_gone', 410],
] as const)('%s has the status %i and the form of an error of the server', async (reason, status) => {
    const response = shareRefusal(new ShareLinkError(reason))
    expect(response?.status).toBe(status)
    expect(await response?.json()).toEqual({
        error: { code: reason, message: expect.stringMatching(/^This .+\.$/) },
    })
})

test.each([
    new Error('invalid_token'),
    Object.assign(new Error('of the server'), { code: 'server_busy' }),
    { reason: 'link_gone' },
    null,
    undefined,
])('another error gives no answer: %s', error => {
    expect(shareRefusal(error)).toBeNull()
})
