import {
    CONNECTION_ESCALATE_AFTER_MS,
    CONNECTION_INDICATOR_DELAY_MS,
    type ConnectionSignals,
    createConnectionTracker,
    noticeLabel,
} from '@tinycld/core/client/internal/lib/connection-indicator'
import { describe, expect, it } from 'vitest'

const HEALTHY: ConnectionSignals = { isOnline: true, isServerReachable: true, isConnected: true }
const OFFLINE = { ...HEALTHY, isOnline: false }
const LOST = { ...HEALTHY, isConnected: false }
const DOWN = { ...LOST, isServerReachable: false }

describe('createConnectionTracker', () => {
    it('is hidden when all is well', () => {
        expect(createConnectionTracker().update(HEALTHY, 0)).toBe('hidden')
    })

    it('shows a problem only after it lasted the delay', () => {
        const tracker = createConnectionTracker()
        expect(tracker.update(LOST, 1_000)).toBe('hidden')
        expect(tracker.update(LOST, 999 + CONNECTION_INDICATOR_DELAY_MS)).toBe('hidden')
        expect(tracker.update(LOST, 1_000 + CONNECTION_INDICATOR_DELAY_MS)).toBe('reconnecting')
    })

    it('hides at once when the problem ends, and counts the next one from its own start', () => {
        const tracker = createConnectionTracker()
        tracker.update(LOST, 0)
        expect(tracker.update(LOST, 5_000)).toBe('reconnecting')
        expect(tracker.update(HEALTHY, 5_001)).toBe('hidden')
        expect(tracker.update(LOST, 5_002)).toBe('hidden')
    })

    it('says offline for as long as there is no network', () => {
        const tracker = createConnectionTracker()
        tracker.update(OFFLINE, 0)
        expect(tracker.update(OFFLINE, 5_000)).toBe('offline')
        expect(tracker.update({ ...DOWN, isOnline: false }, 2 * CONNECTION_ESCALATE_AFTER_MS)).toBe(
            'offline'
        )
    })

    it('drops the offline text at once when the network is back', () => {
        const tracker = createConnectionTracker()
        tracker.update(OFFLINE, 0)
        tracker.update(OFFLINE, 30_000)
        // The connection was down as long as the network was, and that says nothing about the server
        expect(tracker.update(LOST, 30_001)).toBe('reconnecting')
    })

    it('offers options when the health check says that the server is down', () => {
        const tracker = createConnectionTracker()
        tracker.update(LOST, 0)
        expect(tracker.update(DOWN, 2_000)).toBe('unreachable')
    })

    it('offers options when the connection stays lost', () => {
        const tracker = createConnectionTracker()
        tracker.update(LOST, 0)
        expect(tracker.update(LOST, CONNECTION_ESCALATE_AFTER_MS - 1)).toBe('reconnecting')
        expect(tracker.update(LOST, CONNECTION_ESCALATE_AFTER_MS)).toBe('unreachable')
    })
})

describe('noticeLabel', () => {
    it('names the host of the server when there is one', () => {
        expect(noticeLabel('unreachable', 'cloud.example.com')).toBe(
            "Can't reach cloud.example.com. Tap for options"
        )
        expect(noticeLabel('unreachable', null)).toBe("Can't reach the server. Tap for options")
    })
})
