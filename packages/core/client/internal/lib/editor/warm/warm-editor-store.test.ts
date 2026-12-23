import { describe, expect, it, vi } from 'vitest'
import { createWarmEditorStore } from './warm-editor-store'

describe('warm editor store', () => {
    it('gives the editor to the surface that takes it', () => {
        const store = createWarmEditorStore()
        expect(store.holder()).toBeNull()
        store.acquire('note:a')
        expect(store.holder()).toBe('note:a')
        store.acquire('note:b')
        expect(store.holder()).toBe('note:b')
    })

    it('makes a new generation for each new holder, and for the release', () => {
        const store = createWarmEditorStore()
        const first = store.acquire('note:a')
        const second = store.acquire('note:b')
        expect(second).toBeGreaterThan(first)
        store.release('note:b')
        expect(store.generation()).toBeGreaterThan(second)
    })

    // A new generation builds the editor again from the saved text, and the typed text would go away
    it('keeps the generation when the holder takes the editor again', () => {
        const store = createWarmEditorStore()
        const lost = vi.fn()
        const first = store.acquire('note:a', lost)
        expect(store.acquire('note:a', lost)).toBe(first)
        expect(lost).not.toHaveBeenCalled()
    })

    it('tells the old holder while it still has the editor', () => {
        const store = createWarmEditorStore()
        const seen: unknown[] = []
        store.acquire('note:a', () => seen.push([store.holder(), store.generation()]))
        const generation = store.generation()
        store.acquire('note:b')
        expect(seen).toEqual([['note:a', generation]])
    })

    it('gives the editor on when the old holder throws', () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const store = createWarmEditorStore()
        store.acquire('note:a', () => {
            throw new Error('no')
        })
        store.acquire('note:b')
        expect(store.holder()).toBe('note:b')
        expect(logged).toHaveBeenCalledWith('[core.editor.warm.handover]', expect.any(Error), {
            surfaceId: 'note:a',
        })
        logged.mockRestore()
    })

    // A surface that lost the editor still unmounts and releases
    it('ignores the release of a surface that does not hold the editor', () => {
        const store = createWarmEditorStore()
        store.acquire('reply:1')
        store.acquire('note:a')
        expect(store.release('reply:1')).toBe(false)
        expect(store.holder()).toBe('note:a')
        expect(store.release('note:a')).toBe(true)
        expect(store.holder()).toBeNull()
    })

    it('tells its listeners of each change, until they stop', () => {
        const store = createWarmEditorStore()
        const listener = vi.fn()
        const stop = store.subscribe(listener)
        store.acquire('note:a')
        store.release('note:a')
        expect(listener).toHaveBeenCalledTimes(2)
        stop()
        store.acquire('note:a')
        expect(listener).toHaveBeenCalledTimes(2)
    })

    // `useSyncExternalStore` renders without an end when each call gives a new object
    it('gives the same snapshot while nothing changes', () => {
        const store = createWarmEditorStore()
        store.setReady(true)
        const snapshot = store.getSnapshot()
        store.setReady(true)
        expect(store.getSnapshot()).toBe(snapshot)
    })
})
