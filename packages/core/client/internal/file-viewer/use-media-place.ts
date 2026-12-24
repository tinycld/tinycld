import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { useRef } from 'react'

interface Place {
    file: string
    time: number
    isPlaying: boolean
}

/**
 * Keeps the place and the play state of a video or an audio when its address fails: an address ends after some time, also
 * in the middle of a film, and the element of the new address starts at 0. For the component above `ViewerFile`, which
 * stays. Another file starts at 0.
 */
export function useMediaPlace({ url, fileId }: FilePreviewSource) {
    const file = url ?? fileId
    const kept = useRef<Place | null>(null)

    const keep = (media: HTMLMediaElement) => {
        // An address that never loaded says nothing of the place
        if (media.readyState === 0) return
        kept.current = { file, time: media.currentTime, isPlaying: !media.paused }
    }

    const goBack = (media: HTMLMediaElement) => {
        const place = kept.current
        kept.current = null
        if (place?.file !== file) return
        media.currentTime = place.time
        // The browser can refuse it with no press of the user before. The button of the player then does it.
        if (place.isPlaying) media.play().catch(() => {})
    }

    return { keep, goBack }
}
