// @vitest-environment happy-dom
import { proofOf } from '@tinycld/core/client/internal/file-viewer/use-media-place'
import { expect, it } from 'vitest'

/** happy-dom plays nothing, so the test gives the state of the element. */
function mediaThatPlayed(duration: number, times: [number, number][]) {
    const played = {
        length: times.length,
        start: (index: number) => times[index][0],
        end: (index: number) => times[index][1],
    }
    const media = document.createElement('video')
    Object.defineProperty(media, 'duration', { value: duration })
    Object.defineProperty(media, 'played', { value: played })
    return media
}

it.each<[string, number, [number, number][], 'played' | undefined]>([
    ['a minute of a film', 5400, [[100, 160]], 'played'],
    ['50 s of a film', 5400, [[0, 50]], undefined],
    ['a full clip of 30 s', 30, [[0, 30]], 'played'],
    // The last picture starts a little before the end
    ['a full clip, by the clock of the player', 30.02, [[0, 29.98]], 'played'],
    [
        'a clip in two parts',
        30,
        [
            [0, 10],
            [10, 30],
        ],
        'played',
    ],
    ['the end of a clip', 30, [[20, 30]], undefined],
    ['nothing of a clip', 30, [], undefined],
    ['nothing of a file with no length', 0, [], undefined],
    ['30 s of a file with no known end', Number.POSITIVE_INFINITY, [[0, 30]], undefined],
    ['nothing, before the length is known', Number.NaN, [], undefined],
])('%s', (_, duration, times, proof) => {
    expect(proofOf(mediaThatPlayed(duration, times))).toBe(proof)
})
