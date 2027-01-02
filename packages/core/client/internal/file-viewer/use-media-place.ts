import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { fileKeyOf } from '@tinycld/core/client/internal/file-viewer/file-key'
import { useRef } from 'react'
import { Platform } from 'react-native'

interface Place {
    file: string
    time: number
    isPlaying: boolean
    volume: number
    isMuted: boolean
    speed: number
}

const PROOF_SECONDS = 60

/** The last picture or sound can start a little before the end that the file tells. */
const FULL = 0.99

/**
 * For `onFail` of `ViewerFile`: `played` after a minute, or after all of a shorter file. It counts what the element played
 * since its load, without the parts that the user jumped over.
 */
export function proofOf(media: HTMLMediaElement): 'played' | undefined {
    // Only the players of a browser are elements
    if (Platform.OS !== 'web') return undefined
    const { played, duration } = media
    let seconds = 0
    for (let index = 0; index < played.length; index++) {
        seconds += played.end(index) - played.start(index)
    }
    const isFull = seconds > 0 && seconds >= duration * FULL
    return isFull || seconds >= PROOF_SECONDS ? 'played' : undefined
}

/**
 * Keeps the place, the play state and the settings of the player of a video or an audio when its address fails: an address
 * ends after some time, also in the middle of a film, and the element of the new address starts at 0. For the component
 * above `ViewerFile`, which stays. Another file starts at 0.
 */
export function useMediaPlace(source: FilePreviewSource) {
    const file = fileKeyOf(source)
    const kept = useRef<Place | null>(null)

    const keep = (media: HTMLMediaElement) => {
        // An address that never loaded says nothing of the place
        if (Platform.OS !== 'web' || media.readyState === 0) return
        kept.current = {
            file,
            time: media.currentTime,
            isPlaying: !media.paused,
            volume: media.volume,
            isMuted: media.muted,
            speed: media.playbackRate,
        }
    }

    const goBack = (media: HTMLMediaElement) => {
        if (Platform.OS !== 'web') return
        const place = kept.current
        kept.current = null
        if (place?.file !== file) return
        media.currentTime = place.time
        media.volume = place.volume
        media.muted = place.isMuted
        media.playbackRate = place.speed
        // The browser can refuse it with no press of the user before. The button of the player then does it.
        if (place.isPlaying) media.play().catch(() => {})
    }

    return { keep, goBack }
}
