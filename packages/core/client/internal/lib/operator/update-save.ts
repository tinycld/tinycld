// One save of the automatic updates. Each write applies at once, so a save that fails can leave the updates off. The
// server says what is there, before the writes and after a failure: what the form knows can be older.
import {
    type SettingWrite,
    UPDATE_KEYS,
    type UpdateSettings,
    type UpdateValues,
    updateValuesOf,
    updateWrites,
} from './update-window'

export interface UpdateServer {
    read: () => Promise<UpdateSettings>
    /** Asks for a refusal of the value, and writes nothing. */
    check: (write: SettingWrite) => Promise<unknown>
    write: (write: SettingWrite) => Promise<unknown>
}

export interface UpdateSaveInput {
    changes: Partial<UpdateValues>
    /**
     * The state that a failed save before this one left. The switch then shows the choice of the user and not the value
     * of the server, so the save takes `shownAuto`.
     */
    leftBefore: LeftOff | undefined
    shownAuto: boolean
    deviceZone: string
}

/** `off`: the server says that the updates are off. `unknown`: a save turned them off, and the server does not answer. */
export type LeftOff = 'off' | 'unknown'

export function createUpdateSave(server: UpdateServer, input: UpdateSaveInput) {
    const { changes, leftBefore, shownAuto, deviceZone } = input
    const shown = leftBefore === undefined ? changes : { ...changes, auto: shownAuto }
    let wanted: UpdateValues | undefined
    let last: SettingWrite | undefined
    let canBeOff = leftBefore !== undefined

    return {
        /** Can run a second time, after a proof: it then writes the rest of the same values. */
        run: async () => {
            const stored = await server.read()
            wanted ??= { ...updateValuesOf(stored, deviceZone), ...shown }
            const writes = updateWrites(stored, wanted)
            // A refusal of the window or the zone comes before anything is written
            for (const next of writes.filter(({ key }) => key !== UPDATE_KEYS.auto)) {
                last = next
                await server.check(next)
            }
            for (const next of writes) {
                last = next
                // Before the answer: a write whose answer is lost can be there
                if (next.key === UPDATE_KEYS.auto && next.value === 'off') canBeOff = true
                await server.write(next)
            }
        },
        lastWrite: () => last,
        /** After a failure: whether the updates are off although the user did not turn them off. */
        leftOff: async (): Promise<LeftOff | undefined> => {
            if (!canBeOff) return undefined
            const isWanted = wanted?.auto ?? shownAuto
            try {
                const { auto } = await server.read()
                return isWanted && auto?.value !== 'on' ? 'off' : undefined
            } catch {
                // The user sees the failure of the save itself. Also when the user wants them off: they can turn the switch
                // on again before the server answers.
                return 'unknown'
            }
        },
    }
}
