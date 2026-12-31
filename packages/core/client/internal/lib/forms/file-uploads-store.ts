// The uploads of the file fields. They are here and not in a field, so that an upload goes on when the user leaves the
// record, and the field shows it again when they come back.
import type { PickedFile } from '@tinycld/core/client/file-viewer/picked-file'
import type { SentCache } from '@tinycld/core/client/internal/lib/forms/record-files'
import { guardUnload } from '@tinycld/core/client/internal/lib/unload-guard'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

export interface FileUpload {
    phase: 'uploading' | 'saving' | 'failed'
    /** The part of the bytes that went out, 0 to 1. */
    part: number
    cancel: () => void
    /** What a failed upload says, and what a second try sends. */
    message?: string
    picked: PickedFile[]
    sent: SentCache
    /** The files that no second try can send, with the reason. They are not in `picked`. */
    refused?: RefusedFile[]
}

export interface RefusedFile {
    name: string
    message: string
}

interface FileUploadsState {
    /** By field of a record, or by the id of a file of a new record. */
    uploads: Record<string, FileUpload>
    start: (key: string, upload: FileUpload) => void
    change: (key: string, change: Partial<FileUpload>) => void
    end: (key: string) => void
}

export const useFileUploads = create<FileUploadsState>()(set => ({
    uploads: {},
    start: (key, upload) => set(s => ({ uploads: { ...s.uploads, [key]: upload } })),
    change: (key, change) =>
        set(s => {
            const held = s.uploads[key]
            if (!held) return s
            return { uploads: { ...s.uploads, [key]: { ...held, ...change } } }
        }),
    end: key =>
        set(s => {
            const { [key]: _gone, ...rest } = s.uploads
            return { uploads: rest }
        }),
}))

// A closed tab loses each file that is not stored, also the one of a failed upload. A refused file cannot be stored
const hasUnstored = ({ phase, picked }: FileUpload) => phase !== 'failed' || picked.length > 0
guardUnload(() => Object.values(useFileUploads.getState().uploads).some(hasUnstored))

// An upload that runs would go on with no field to show it, and after it a write in the name of the user before
resetOnUserChange({
    getInitialState: useFileUploads.getInitialState,
    setState: (state: FileUploadsState, replace: true) => {
        for (const upload of Object.values(useFileUploads.getState().uploads)) upload.cancel()
        useFileUploads.setState(state, replace)
    },
})
