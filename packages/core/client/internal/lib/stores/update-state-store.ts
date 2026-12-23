import type { UpdateState } from '@ferrobase/client/updates'
import { create } from '@tinycld/core/client/lib/store'

interface UpdateStateStore {
    /** Null before the first answer of the current server, and always on the web. Only `app-updates.native.ts` writes it. */
    state: UpdateState | null
    /** The user closed the notice about this reason of a refusal. Another start of the app shows it again. */
    closedReason: string | null
    /** A check after a refused connection runs. Only `stale-recovery.ts` writes it. */
    isChecking: boolean
    closeNotice: () => void
}

export const useUpdateStateStore = create<UpdateStateStore>()(set => ({
    state: null,
    closedReason: null,
    isChecking: false,
    closeNotice: () =>
        set(({ state }) => ({ closedReason: state?.status === 'refused' ? state.reason : null })),
}))
