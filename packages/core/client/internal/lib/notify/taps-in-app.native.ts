import { device } from '@tinycld/core/client/internal/lib/notify/device'
import {
    confirmedUserOn,
    knownServers,
    userOn,
} from '@tinycld/core/client/internal/lib/notify/signed-in-users'
import { createTaps } from '@tinycld/core/client/internal/lib/notify/taps'
import { openCurrentServer } from '@tinycld/core/client/internal/lib/open-current-server'
import { switchToServer } from '@tinycld/core/client/internal/lib/server-handoff'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { getResolvedAddress } from '@tinycld/core/client/lib/server-address'
import { subscribeSession, subscribeUsers } from '@tinycld/core/client/lib/session'
import type { Href } from 'one'

/** The presses on the notifications of the system. The first import takes the one that started the app. */
const taps = createTaps({
    notifications: device.notifications,
    read: () => {
        const current = getResolvedAddress()
        return {
            current,
            servers: knownServers(),
            // A page of the server on the screen opens only after the server said who the user is
            userOn: url => (url === current ? confirmedUserOn(url) : userOn(url)),
        }
    },
    onChange: listener => {
        subscribeUsers(listener)
        subscribeSession(listener)
    },
    open: href => openPage(href as Href, { action: 'navigate' }),
    switchTo: url => {
        const isThere = switchToServer(url)
        if (isThere) openCurrentServer()
        return isThere
    },
})

/** The pages of the app can open from now on. */
export const setTapsReady = (): void => taps.setReady()
