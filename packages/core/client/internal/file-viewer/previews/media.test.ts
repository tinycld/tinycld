// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { AudioPreview } from '@tinycld/core/client/internal/file-viewer/previews/AudioPreview'
import { VideoPreview } from '@tinycld/core/client/internal/file-viewer/previews/VideoPreview'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../../../tests/element'

afterEach(cleanup)

const shared = (name: string): FilePreviewSource => ({
    fileId: '',
    displayName: name,
    mimeType: 'video/webm',
    size: 1,
    url: `https://files.test/share/${name}`,
})

interface Playback {
    currentTime: number
    paused: boolean
    readyState: number
    volume?: number
    muted?: boolean
    playbackRate?: number
    played?: TimeRanges
}

/** happy-dom plays nothing, so the test gives the state of the element. */
function setPlayback(media: HTMLMediaElement, playback: Playback) {
    for (const [name, value] of Object.entries(playback)) {
        Object.defineProperty(media, name, { value, writable: true, configurable: true })
    }
    media.play = vi.fn(async () => {})
}

const START: Playback = { currentTime: 0, paused: true, readyState: 0 }

describe.each([
    ['video', VideoPreview],
    ['audio', AudioPreview],
])('%s', (tag, Preview) => {
    function show() {
        const view = render(h(Preview, { source: shared('a'), onClose: () => {} }))
        const media = () => {
            const element = view.container.querySelector<HTMLMediaElement>(tag)
            if (element === null) throw new Error(`no ${tag}`)
            return element
        }
        const fail = (playback: Playback) => {
            setPlayback(media(), playback)
            fireEvent.error(media())
        }
        const tryAgain = () => {
            fireEvent.click(view.getByText('Try again'))
            setPlayback(media(), START)
        }
        const load = () => {
            fireEvent.loadedMetadata(media())
            return media()
        }
        return { ...view, fail, tryAgain, load }
    }

    it.each([
        ['goes on', false, 1],
        ['stays paused', true, 0],
    ])('%s at the same place after a new load', (_, paused, plays) => {
        const { fail, tryAgain, load } = show()
        fail({ currentTime: 12, paused, readyState: 2 })
        tryAgain()
        // This load ends before the file told its length: the place is that of the first one
        fail(START)
        tryAgain()
        const media = load()
        expect(media.currentTime).toBe(12)
        expect(media.play).toHaveBeenCalledTimes(plays)
    })

    it('keeps the volume, the mute and the speed after a new load', () => {
        const { fail, tryAgain, load } = show()
        const chosen = { volume: 0.25, muted: true, playbackRate: 1.5 }
        fail({ currentTime: 12, paused: true, readyState: 2, ...chosen })
        tryAgain()
        expect(load()).toMatchObject(chosen)
    })

    it('plays on when the page gets a new address, and goes on with one after a failure', async () => {
        const renewUrl = vi.fn(async () => 'https://files.test/share/third')
        const sourceAt = (name: string) => ({ ...shared(name), fileId: 'the file', renewUrl })
        const { rerender, container } = show()
        const showAt = (name: string) =>
            rerender(h(Preview, { source: sourceAt(name), onClose: () => {} }))
        const media = () => container.querySelector<HTMLMediaElement>(tag)
        showAt('first')
        const first = media()
        showAt('second')
        expect(media()).toBe(first)
        expect(first?.src).toContain('/share/first')

        // The newer address that is there comes before a request
        const failed = async (...times: [number, number][]) => {
            const element = media()
            if (element === null) throw new Error(`no ${tag}`)
            const played = {
                length: times.length,
                start: (index: number) => times[index][0],
                end: (index: number) => times[index][1],
            }
            setPlayback(element, { currentTime: 12, paused: false, readyState: 2, played })
            await act(async () => void fireEvent.error(element))
        }
        await failed([0, 59])
        expect(media()?.src).toContain('/share/second')
        expect(renewUrl).not.toHaveBeenCalled()
        // The two parts are together 60 s: the file works, so two more addresses can load
        await failed([0, 20], [100, 140])
        expect(media()?.src).toContain('/share/third')
        showAt('fourth')
        await failed([0, 20], [100, 139])
        expect(media()?.src).toContain('/share/fourth')
        showAt('fifth')
        await failed()
        expect(media()).toBeNull()
        expect(renewUrl).toHaveBeenCalledTimes(1)
        expect(container.textContent).toContain('Download')
    })

    it('starts another file at 0', () => {
        const { fail, tryAgain, load, rerender } = show()
        fail({ currentTime: 12, paused: false, readyState: 2 })
        tryAgain()
        fail(START)
        rerender(h(Preview, { source: shared('b'), onClose: () => {} }))
        const media = load()
        expect(media.src).toContain('/share/b')
        expect(media.currentTime).toBe(0)
    })
})
