import { newId } from '@ferrobase/client'
import type { PickedFile } from '@tinycld/core/client/file-viewer/picked-file'
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

interface PendingFilesState {
    files: Record<string, PickedFile>
    add: (picked: PickedFile[]) => string[]
    remove: (id: string) => void
    clear: () => void
}

/**
 * Files picked on a public form or a create form, held until the save. The
 * form's value for the field is the local ids, so required checks work as for
 * any file field; the save reads the files back by id.
 */
export const usePendingFiles = create<PendingFilesState>()(set => ({
    files: {},
    add: picked => {
        const entries = picked.map(file => [newId(), file] as const)
        set(s => ({ files: { ...s.files, ...Object.fromEntries(entries) } }))
        return entries.map(([id]) => id)
    },
    remove: id =>
        set(s => {
            const { [id]: _gone, ...rest } = s.files
            return { files: rest }
        }),
    clear: () => set({ files: {} }),
}))

// The files of one user must not go to the record of the next one
resetOnUserChange(usePendingFiles)
