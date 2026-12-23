import {
    documentAssetToPickedFile,
    imageAssetToPickedFile,
    type PickedFile,
    uploadFileToPickedFile,
} from '@tinycld/core/client/file-viewer/picked-file'
import {
    pickFromSheet,
    untilUserChange,
} from '@tinycld/core/client/internal/file-viewer/picker-sheet-store'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { uploadFileFromUri } from '@tinycld/core/client/lib/upload-file'
import { One } from 'one'
import { Platform } from 'react-native'

export type PickerSource = 'photoLibrary' | 'camera' | 'documents'

export interface PickFilesOptions {
    /** The sources to offer on native. Web always opens a file input. */
    sources?: PickerSource[]
    /** The default is true. The camera always gives one photo. */
    multiple?: boolean
    /**
     * Each entry is a MIME type, such as `image/*`. An extension (`.csv`) is not one: native rejects it. The types limit
     * the file input, the documents and the photo library, and with no image type the camera is not offered.
     */
    mimeTypes?: string[]
}

interface Choice {
    multiple: boolean
    mimeTypes?: string[]
}

/** Gives `pickFiles`, which resolves with no files when the user cancels, and rejects when a picker fails. */
export function usePickFiles() {
    return PICKER
}

const PICKER = { pickFiles }

function pickFiles({
    sources = ['photoLibrary', 'camera', 'documents'],
    multiple = true,
    mimeTypes,
}: PickFilesOptions = {}): Promise<PickedFile[]> {
    const choice = { multiple, mimeTypes: mimeTypes?.length ? mimeTypes : undefined }
    const abandoned = new AbortController()
    // With no wait before it: a browser opens a file input only during the press of the user
    const picking =
        Platform.OS === 'web'
            ? openWebFileInput(choice, abandoned.signal)
            : openNativePicker(sources, choice)
    return untilUserChange(picking, () => abandoned.abort())
}

// Not the pickers of One: on web they give a `blob:` address and not the `File`, and the page policy of the server
// refuses a `fetch` of that address
function openWebFileInput(
    { multiple, mimeTypes }: Choice,
    abandoned: AbortSignal
): Promise<PickedFile[]> {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return Promise.resolve([])
    return new Promise(resolve => {
        const input = document.createElement('input')
        input.type = 'file'
        if (multiple) input.multiple = true
        if (mimeTypes) input.accept = mimeTypes.join(',')
        // In the DOM while the dialog is open: a detached input can be
        // garbage-collected mid-pick, and its change event dies with it.
        input.style.display = 'none'
        document.body.appendChild(input)
        let settled = false
        const settle = (files: PickedFile[]) => {
            if (settled) return
            settled = true
            input.remove()
            resolve(files)
        }
        input.onchange = () => {
            const files = input.files ? Array.from(input.files).map(uploadFileToPickedFile) : []
            settle(files)
        }
        // Dismissal fires 'cancel' in every supported browser (Chromium 113+,
        // Safari 16.4+, Firefox 91+). There is deliberately NO window-focus
        // fallback: the change event lands after the window refocuses, by an
        // OS-dependent delay no grace period can bound, so a focus-based
        // cancel detector discards real selections.
        input.addEventListener('cancel', () => settle([]))
        // So that the input of a request that nobody waits for does not stay in the document
        abandoned.addEventListener('abort', () => settle([]))
        input.click()
    })
}

function openNativePicker(sources: PickerSource[], choice: Choice): Promise<PickedFile[]> {
    const kinds = mediaKinds(choice.mimeTypes)
    const isOffered: Record<PickerSource, boolean> = {
        // The library cannot open with no media kind
        photoLibrary: kinds.length > 0,
        camera: kinds.includes('images'),
        documents: true,
    }
    const offered = sources.filter(source => isOffered[source])
    const launch = (source: PickerSource) => launchSource(source, choice)
    if (offered.length === 0) {
        return Promise.reject(new Error('No source of the request can give a file of these types'))
    }
    return offered.length === 1 ? launch(offered[0]) : pickFromSheet(offered, launch)
}

/** The kinds of media that the types permit. The camera gives an image. */
function mediaKinds(mimeTypes: string[] | undefined) {
    const permits = (kind: string) =>
        mimeTypes?.some(type => type === '*/*' || type.startsWith(`${kind}/`)) ?? true
    const images = permits('image') ? ['images' as const] : []
    const videos = permits('video') ? ['videos' as const] : []
    return [...images, ...videos]
}

async function launchSource(source: PickerSource, choice: Choice): Promise<PickedFile[]> {
    if (source === 'documents') return pickDocuments(choice)
    if (source === 'photoLibrary') return pickFromLibrary(choice)
    return takePhoto()
}

async function pickDocuments({ multiple, mimeTypes }: Choice): Promise<PickedFile[]> {
    const { assets } = await One.DocumentPicker.getDocument({ multiple, type: mimeTypes })
    return (assets ?? []).map(asset => documentAssetToPickedFile(asset, uploadFileFromUri))
}

async function pickFromLibrary({ multiple, mimeTypes }: Choice): Promise<PickedFile[]> {
    const { assets } = await One.ImagePicker.launchLibrary({
        mediaTypes: mediaKinds(mimeTypes),
        // 0 is no limit
        selectionLimit: multiple ? 0 : 1,
    })
    return (assets ?? []).map(asset => imageAssetToPickedFile(asset, uploadFileFromUri))
}

async function takePhoto(): Promise<PickedFile[]> {
    const { granted } = await One.ImagePicker.requestCameraPermissions()
    if (!granted) {
        useToastStore.getState().addToast({
            title: 'Camera access required',
            body: 'Grant camera permission in Settings to take a photo.',
            variant: 'warning',
            duration: 5000,
        })
        return []
    }
    const { assets } = await One.ImagePicker.launchCamera({ mediaTypes: 'images' })
    return (assets ?? []).map(asset => imageAssetToPickedFile(asset, uploadFileFromUri))
}
