import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'
import { useShallow } from 'zustand/react/shallow'

export type UploadStatus = 'pending' | 'uploading' | 'done' | 'error'

export interface UploadingFile {
    id: string
    name: string
    /** What the files belong to, for example the id of a record. Each place shows only the uploads of its own scope. */
    scopeId: string
    size: number
    loaded: number
    status: UploadStatus
    errorMessage?: string
    /**
     * The address of an image on this device, to show it before the server has it. `uploadFileUri` of `lib/upload-file`
     * makes one.
     *
     * **The store releases the address when the row goes away,** so make it only for the store, and use it nowhere else.
     * The maker cannot do it: a change of the user empties the store, and tells nobody.
     */
    previewUri?: string
}

interface UploadStoreState {
    uploadingFiles: UploadingFile[]
    add: (entries: UploadingFile[]) => void
    /** Does nothing when the row is gone, so a late answer cannot bring back an upload of the user before. */
    update: (id: string, patch: Partial<UploadingFile>) => void
    remove: (id: string) => void
    /** For a timer after the end of an upload. In the meantime the user can start it again, and then the row stays. */
    clearDoneById: (id: string) => void
}

/**
 * The uploads that run or failed. In a store, because the part that starts an upload is often not the part that shows
 * it. It only shows them: `uploadFile` of `useFiles()` sends the bytes, and stops at a change of the user, which also
 * empties the store. Call `add` in the press or the drop itself, not after a request: the user can change in that time.
 */
export const useUploadStore = create<UploadStoreState>()(set => {
    const change = (next: (files: UploadingFile[]) => UploadingFile[]) =>
        set(({ uploadingFiles }) => ({ uploadingFiles: next(uploadingFiles) }))
    return {
        uploadingFiles: [],
        add: entries => change(files => [...files, ...entries]),
        update: (id, patch) =>
            change(files => files.map(file => (file.id === id ? { ...file, ...patch } : file))),
        remove: id => change(files => files.filter(file => file.id !== id)),
        clearDoneById: id =>
            change(files => files.filter(file => file.id !== id || file.status !== 'done')),
    }
})

// It has names of files and addresses of images
resetOnUserChange(useUploadStore)

useUploadStore.subscribe(({ uploadingFiles }, { uploadingFiles: before }) => {
    if (uploadingFiles === before) return
    const inUse = new Set(uploadingFiles.map(({ previewUri }) => previewUri))
    for (const { previewUri } of before) {
        // A phone has the address of the file itself
        if (!previewUri?.startsWith('blob:') || inUse.has(previewUri)) continue
        URL.revokeObjectURL(previewUri)
    }
})

/** From 0 to 1. A file with no size gives 0. */
export function uploadProgress({ size, loaded }: UploadingFile): number {
    return size > 0 ? Math.min(1, loaded / size) : 0
}

/** The uploads of one scope. An upload of another scope does not render the component again. */
export const useUploadsForScope = (scopeId: string): UploadingFile[] =>
    useUploadStore(
        useShallow(({ uploadingFiles }) => uploadingFiles.filter(file => file.scopeId === scopeId))
    )
