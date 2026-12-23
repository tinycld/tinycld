import type { UpdateState } from '@ferrobase/client/updates'
import { create } from '@tinycld/core/client/lib/store'

interface UpdateStateStore {
    /** Null before the first answer of the current server, and always on the web. Only `app-updates.native.ts` writes it. */
    state: UpdateState | null
}

export const useUpdateStateStore = create<UpdateStateStore>()(() => ({ state: null }))
