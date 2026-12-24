import { create } from '@tinycld/core/client/lib/store'

/** What Continue does on the step that shows. */
export interface ContinueAction {
    label: string
    onPress: () => void
    isDisabled: boolean
    /** The press saves something, so the button waits until the server can be reached. */
    requiresServer: boolean
}

/** What Back does on a step that has parts of its own. */
export interface BackAction {
    onPress: () => void
}

interface SetupFooterState {
    action: ContinueAction | null
    back: BackAction | null
    /** Puts Continue in the footer. It gives the function that takes it away again. */
    publishContinue: (action: ContinueAction) => () => void
    publishBack: (back: BackAction) => () => void
}

/**
 * The buttons in the footer of the setup. The frame draws them, and only the step knows what they do. One step shows at
 * a time, so there is one place for each. How far the setup is stays in its row on the server, and not here.
 */
export const useSetupFooterStore = create<SetupFooterState>()(set => ({
    action: null,
    back: null,
    // Takes away only its own button: the next step can come before the last one goes
    publishContinue: action => {
        set({ action })
        return () => set(state => (state.action === action ? { action: null } : state))
    },
    publishBack: back => {
        set({ back })
        return () => set(state => (state.back === back ? { back: null } : state))
    },
}))
