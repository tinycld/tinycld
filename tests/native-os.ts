import { Platform, TextInput } from 'react-native'

/** React Native Web answers as this system from now on. The test puts the first `Platform.OS` back. */
export function setOS(os: typeof Platform.OS) {
    Platform.OS = os
    // React Native Web has this function only with its older name
    const state = TextInput.State as unknown as Record<string, () => unknown>
    state.currentlyFocusedInput = () => state.currentlyFocusedField()
}
