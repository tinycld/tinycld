// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { usePickFiles } from '@tinycld/core/client/file-viewer/use-pick-files'
import { usePickerSheetStore } from '@tinycld/core/client/internal/file-viewer/picker-sheet-store'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { beforeEach, expect, test, vi } from 'vitest'

// Node cannot load the native modules
const device = vi.hoisted(() => ({
    documents: vi.fn(),
    library: vi.fn(),
    camera: vi.fn(),
    permission: vi.fn(),
}))

vi.mock('one', () => ({
    One: {
        Storage: localStorage,
        DocumentPicker: { getDocument: device.documents },
        ImagePicker: {
            launchLibrary: device.library,
            launchCamera: device.camera,
            requestCameraPermissions: device.permission,
        },
        FileSystem: {
            File: class {
                size = 321
            },
        },
    },
}))
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))
vi.mock('react-native-keychain', () => ({ getAllGenericPasswordServices: async () => [] }))
vi.mock('@ferrobase/client/auth/native', () => ({
    secureStorage: () => ({ get: async () => null, set: async () => {} }),
}))

const CANCELED = { canceled: true, assets: null }
const uri = 'file:///cache/a'

beforeEach(() => {
    vi.resetAllMocks()
    device.documents.mockResolvedValue(CANCELED)
    device.library.mockResolvedValue(CANCELED)
    device.camera.mockResolvedValue(CANCELED)
    device.permission.mockResolvedValue({ granted: true })
    useToastStore.setState({ toasts: [] })
})

const { pickFiles } = renderHook(() => usePickFiles()).result.current

test('the document picker gets the types and the number', async () => {
    device.documents.mockResolvedValue({
        canceled: false,
        assets: [{ uri, name: 'a.pdf', mimeType: 'application/pdf' }],
    })
    const files = await pickFiles({ sources: ['documents'], mimeTypes: ['application/pdf'] })
    expect(device.documents).toHaveBeenCalledWith({ multiple: true, type: ['application/pdf'] })
    // The picker gave no size
    expect(files).toEqual([
        {
            name: 'a.pdf',
            type: 'application/pdf',
            size: 321,
            file: { uri, name: 'a.pdf', type: 'application/pdf', size: 321 },
        },
    ])
})

test.each([
    [undefined, ['images', 'videos']],
    [['*/*'], ['images', 'videos']],
    [['image/*'], ['images']],
    [['video/mp4'], ['videos']],
    [['application/pdf', 'image/png'], ['images']],
])('the photo library offers the media kinds of %j', async (mimeTypes, mediaTypes) => {
    await pickFiles({ sources: ['photoLibrary'], mimeTypes })
    expect(device.library).toHaveBeenCalledWith({ mediaTypes, selectionLimit: 0 })
})

test('a single pick of the library has a limit of 1', async () => {
    await pickFiles({ sources: ['photoLibrary'], multiple: false })
    expect(device.library).toHaveBeenCalledWith(expect.objectContaining({ selectionLimit: 1 }))
})

test('with no image type and no video type, only the documents open, with no sheet', async () => {
    expect(await pickFiles({ mimeTypes: ['application/pdf'] })).toEqual([])
    expect(usePickerSheetStore.getState().request).toBeNull()
    expect(device.documents).toHaveBeenCalled()
})

test('the sheet does not offer the camera when no type permits an image', async () => {
    const picking = pickFiles({ mimeTypes: ['video/*'] })
    const request = usePickerSheetStore.getState().request
    expect(request?.sources).toEqual(['photoLibrary', 'documents'])
    request?.choose('photoLibrary')
    expect(await picking).toEqual([])
})

test('a request with no source that has the types rejects', async () => {
    const picking = pickFiles({ sources: ['photoLibrary'], mimeTypes: ['application/pdf'] })
    await expect(picking).rejects.toThrow('No source')
    expect(device.library).not.toHaveBeenCalled()
})

test('a refused camera permission shows a message and gives no files', async () => {
    device.permission.mockResolvedValue({ granted: false })
    expect(await pickFiles({ sources: ['camera'] })).toEqual([])
    expect(device.camera).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts).toMatchObject([
        {
            title: 'Camera access required',
            body: 'Grant camera permission in Settings to take a photo.',
            duration: 5000,
        },
    ])
})

test('a picker that fails rejects', async () => {
    device.camera.mockRejectedValue(new Error('no camera'))
    await expect(pickFiles({ sources: ['camera'] })).rejects.toThrow('no camera')
})
