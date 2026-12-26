import { tellEndedSessions } from '@tinycld/core/client/internal/lib/ended-session-notice'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'

const fake = vi.hoisted(() => ({
    session: null as { url: string; auth: { state: string; lastUserId: string | null } } | null,
    tellUser: (_url: string, _userId: string | null) => {},
    tellSession: () => {},
    tellSignOutOfTab: () => {},
    userOfOtherTab: null as string | null,
}))

vi.mock('@tinycld/core/client/lib/session', () => ({
    currentSession: () => fake.session,
    isOtherTabUser: (userId: string) =>
        fake.userOfOtherTab !== null && fake.userOfOtherTab !== userId,
    subscribeUsers: (listener: typeof fake.tellUser) => {
        fake.tellUser = listener
    },
    subscribeSession: (listener: () => void) => {
        fake.tellSession = listener
    },
    subscribeTabSignOuts: (listener: () => void) => {
        fake.tellSignOutOfTab = listener
    },
}))

const newAuth = () => ({ state: 'signedIn', lastUserId: 'ann' as string | null })
const notice = () => useSignInNoticeStore.getState().notice

function show(url: string, auth: ReturnType<typeof newAuth>) {
    fake.session = { url, auth }
    fake.tellSession()
}

function signedIn(url: string) {
    const auth = newAuth()
    show(url, auth)
    fake.tellUser(url, 'ann')
    return auth
}

function endByServer(url: string, auth: ReturnType<typeof newAuth>) {
    auth.state = 'signedOut'
    fake.tellUser(url, null)
}

tellEndedSessions()

beforeEach(() => {
    useSignInNoticeStore.getState().clear()
})

it('tells that the server ended the session, and nothing after a sign-out of the user', () => {
    endByServer('https://a.test', signedIn('https://a.test'))
    expect(notice()).toContain('disabled or removed')

    const auth = signedIn('https://a.test')
    expect(notice()).toBeNull()
    auth.lastUserId = null
    endByServer('https://a.test', auth)
    expect(notice()).toBeNull()
})

it('shows no notice when a renewal gave the user that another tab signed in', () => {
    const auth = signedIn('https://a.test')
    fake.userOfOtherTab = 'bob'
    onTestFinished(() => {
        fake.userOfOtherTab = null
    })
    endByServer('https://a.test', auth)
    expect(notice()).toBeNull()
})

// The end of the connection can come before the event of the store
it('takes the notice away when the mark of a sign-out in another tab comes after the end', () => {
    endByServer('https://a.test', signedIn('https://a.test'))
    expect(notice()).not.toBeNull()
    fake.tellSignOutOfTab()
    expect(notice()).toBeNull()
})

it('shows no notice when the end comes after the mark', () => {
    const auth = signedIn('https://a.test')
    fake.tellSignOutOfTab()
    endByServer('https://a.test', auth)
    expect(notice()).toBeNull()
})

it('shows the notice only on the form of its server, also when the session ended out of sight', () => {
    const first = signedIn('https://a.test')
    signedIn('https://b.test')
    endByServer('https://a.test', first)
    expect(notice()).toBeNull()
    show('https://a.test', first)
    expect(notice()).not.toBeNull()

    show('https://c.test', newAuth())
    expect(notice()).toBeNull()
})
