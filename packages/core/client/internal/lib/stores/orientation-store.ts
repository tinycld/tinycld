import type { AppOrientation } from '@tinycld/core/client/internal/lib/safe-area-resolve'
import { create } from '@tinycld/core/client/lib/store'
import { One } from 'one'
import { Platform } from 'react-native'

export interface OrientationState {
    orientation: AppOrientation
    setOrientation: (orientation: AppOrientation) => void
}

// 'unknown' until the first orientation event: resolveInsets passes symmetric
// insets through for it, so the pre-event frames can never put content under
// the sensor housing.
export const useOrientationStore = create<OrientationState>()(set => ({
    orientation: 'unknown',
    setOrientation: orientation => set({ orientation }),
}))

// Mechanical mapping only — the physical which-side judgment lives solely in
// islandSide() in safe-area-resolve.ts. One gives the interface orientation,
// as the names of that function expect.
const APP_ORIENTATIONS = {
    unknown: 'unknown',
    portrait: 'portrait',
    portraitUpsideDown: 'portrait',
    landscapeLeft: 'landscape-left',
    landscapeRight: 'landscape-right',
} as const satisfies Record<string, AppOrientation>

const follow = (orientation: keyof typeof APP_ORIENTATIONS) =>
    useOrientationStore.getState().setOrientation(APP_ORIENTATIONS[orientation])

// One subscription for the entire app, mirroring window-size-store. iOS-only:
// the correction this feeds exists because iOS reports symmetric landscape
// insets; Android/web insets are already per-side-correct and need no
// orientation input. A failure leaves the store at 'unknown', which keeps the
// symmetric insets.
if (Platform.OS === 'ios') {
    One.ScreenOrientation.getOrientation()
        .then(follow)
        .catch(() => {})
    One.ScreenOrientation.addChangeListener(follow)
}
