import type { PickedFile } from '@tinycld/core/client/file-viewer/picked-file'
import type { PickerSource } from '@tinycld/core/client/file-viewer/use-pick-files'
import { subscribeDb } from '@tinycld/core/client/lib/data'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

export interface PickerSheetRequest {
    sources: PickerSource[]
    /** Opens the picker of the source. The sheet stays open until that picker ends. */
    choose: (source: PickerSource) => void
    /** Ends the request with no files. After a choice it does nothing: the picker then gives the result. */
    dismiss: () => void
}

/**
 * The request of the sheet that offers the sources of a file on native.
 *
 * `FilePickerSheetHost` draws the sheet, one time, in the layout. A sheet rests at the bottom of its parent, so a sheet
 * beside the button of the caller would rest at the bottom of that panel and not on the tab bar.
 */
export const usePickerSheetStore = create<{ request: PickerSheetRequest | null }>()(() => ({
    request: null,
}))
resetOnUserChange(usePickerSheetStore)

export function dismissPickerSheet(): void {
    const { request } = usePickerSheetStore.getState()
    usePickerSheetStore.setState({ request: null })
    request?.dismiss()
}

/** Opens the sheet, and gives the files of the source that the user chooses. A new request ends the one before. */
export function pickFromSheet(
    sources: PickerSource[],
    launch: (source: PickerSource) => Promise<PickedFile[]>
): Promise<PickedFile[]> {
    dismissPickerSheet()
    return new Promise((resolve, reject) => {
        let isChosen = false
        const request: PickerSheetRequest = {
            sources,
            dismiss: () => {
                if (!isChosen) resolve([])
            },
            choose: source => {
                if (isChosen) return
                isChosen = true
                launch(source)
                    .finally(() =>
                        usePickerSheetStore.setState(state =>
                            state.request === request ? { request: null } : state
                        )
                    )
                    .then(resolve, reject)
            },
        }
        usePickerSheetStore.setState({ request })
    })
}

/** The files of `picking`, or none when the user changes first: the files of one user must not go to the next one. */
export function untilUserChange(picking: Promise<PickedFile[]>): Promise<PickedFile[]> {
    return new Promise((resolve, reject) => {
        const stop = subscribeDb(() => resolve([]))
        picking.then(resolve, reject).finally(stop)
    })
}
