import { useClassifierStatus } from '@tinycld/core/client/internal/lib/classifier/use-classifier-status'

/**
 * If the classifier can be used now: it has a key and no pause. `isKnown` is false during the request, after it failed
 * and for a guest, so that a screen shows no state then, and does not read a failure as "off".
 *
 *     const { available, isKnown } = useClassifierAvailable()
 */
export function useClassifierAvailable() {
    const { data, isSuccess } = useClassifierStatus()
    return { available: data?.available ?? false, isKnown: isSuccess }
}
