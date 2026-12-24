// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import {
    type UploadingFile,
    uploadProgress,
    useUploadStore,
    useUploadsForScope,
} from '@tinycld/core/client/file-viewer/upload-store'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { add, update, remove, clearDoneById } = useUploadStore.getState()

function entry(patch: Partial<UploadingFile> = {}): UploadingFile {
    return {
        id: 'u1',
        name: 'photo.png',
        scopeId: 'widget1',
        size: 1000,
        loaded: 0,
        status: 'pending',
        ...patch,
    }
}

const rows = () => useUploadStore.getState().uploadingFiles
const ids = () => rows().map(({ id }) => id)

beforeEach(() => useUploadStore.setState({ uploadingFiles: [] }))
afterEach(cleanup)

describe('useUploadStore', () => {
    it('keeps the uploads that are there when more come', () => {
        add([entry({ id: 'a', scopeId: 'widget1' })])
        add([entry({ id: 'b', scopeId: 'widget2' })])
        expect(ids()).toEqual(['a', 'b'])
    })

    it('changes one upload and leaves the others alone', () => {
        add([entry({ id: 'a' }), entry({ id: 'b' })])
        update('a', { loaded: 500, status: 'uploading' })
        expect(rows()).toMatchObject([
            { id: 'a', loaded: 500, status: 'uploading' },
            { id: 'b', loaded: 0, status: 'pending' },
        ])
    })

    it('removes one upload', () => {
        add([entry({ id: 'a' }), entry({ id: 'b' })])
        remove('a')
        expect(ids()).toEqual(['b'])
    })

    it('clears only an upload that is done', () => {
        add([
            entry({ id: 'done', status: 'done' }),
            entry({ id: 'again', status: 'uploading' }),
            entry({ id: 'failed', status: 'error', errorMessage: 'too large' }),
        ])
        for (const id of ids()) clearDoneById(id)
        expect(ids()).toEqual(['again', 'failed'])
    })
})

describe('the address of an image', () => {
    /** The addresses that no longer work. */
    let released: string[]

    beforeEach(() => {
        released = []
        vi.spyOn(URL, 'revokeObjectURL').mockImplementation(uri => void released.push(uri))
    })
    afterEach(() => vi.restoreAllMocks())

    it('is released when its row goes away, and not before', () => {
        add([
            entry({ id: 'a', previewUri: 'blob:a' }),
            entry({ id: 'b', previewUri: 'blob:b' }),
            entry({ id: 'c' }),
        ])
        update('a', { loaded: 500 })
        update('b', { status: 'done' })
        remove('c')
        expect(released).toEqual([])
        clearDoneById('b')
        expect(released).toEqual(['blob:b'])
        remove('a')
        expect(released).toEqual(['blob:b', 'blob:a'])
    })

    it('is released with a new one, and when the store is emptied for the next user', () => {
        add([entry({ id: 'a', previewUri: 'blob:a' })])
        update('a', { previewUri: 'blob:b' })
        expect(released).toEqual(['blob:a'])
        useUploadStore.setState(useUploadStore.getInitialState(), true)
        expect(released).toEqual(['blob:a', 'blob:b'])
    })

    it('stays when another row has it', () => {
        add([entry({ id: 'a', previewUri: 'blob:a' }), entry({ id: 'b', previewUri: 'blob:a' })])
        remove('a')
        expect(released).toEqual([])
        remove('b')
        expect(released).toEqual(['blob:a'])
    })

    it('of a file on a phone is not one to release', () => {
        add([entry({ id: 'a', previewUri: 'file:///a.png' })])
        remove('a')
        expect(released).toEqual([])
    })
})

describe('useUploadsForScope', () => {
    it('gives the uploads of its scope, and does not render for another one', () => {
        add([entry({ id: 'a' }), entry({ id: 'b', scopeId: 'widget2' })])
        let renders = 0
        const { result } = renderHook(() => {
            renders += 1
            return useUploadsForScope('widget1')
        })
        expect(result.current.map(({ id }) => id)).toEqual(['a'])
        act(() => update('b', { loaded: 500 }))
        expect(renders).toBe(1)
        act(() => update('a', { loaded: 500 }))
        expect(result.current).toMatchObject([{ id: 'a', loaded: 500 }])
    })
})

describe('uploadProgress', () => {
    it('is the part of the bytes that left the device', () => {
        expect(uploadProgress(entry({ size: 1000, loaded: 250 }))).toBe(0.25)
    })

    it('is never more than 1', () => {
        expect(uploadProgress(entry({ size: 1000, loaded: 1200 }))).toBe(1)
    })

    it('is 0 for a file with no size', () => {
        expect(uploadProgress(entry({ size: 0, loaded: 10 }))).toBe(0)
    })
})
