// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import {
    type EditorMount,
    EditorMountProvider,
    useEditorMount,
    useEditorMountOptional,
} from '@tinycld/core/client/lib/editor/editor-mount'
import { createElement, type ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

afterEach(cleanup)

const sample: EditorMount = {
    itemId: 'it1',
    itemName: 'Doc',
    itemFile: '',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    identity: { kind: 'member', userId: 'u1', displayName: 'Ada', color: 'hsl(1, 70%, 45%)' },
    role: 'editor',
    capabilities: { canEdit: true, canComment: true, canUseFileActions: true, canMention: true },
    realtimeCredential: { kind: 'auth' },
}

const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(EditorMountProvider, { value: sample, children })

test('the provider gives the mount to both hooks', () => {
    expect(renderHook(() => useEditorMount(), { wrapper }).result.current).toBe(sample)
    expect(renderHook(() => useEditorMountOptional(), { wrapper }).result.current).toBe(sample)
})

test('useEditorMount throws with no provider', () => {
    // React also writes the error to the console
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => renderHook(() => useEditorMount())).toThrow(/EditorMountProvider/)
    error.mockRestore()
})

test('useEditorMountOptional gives null with no provider', () => {
    expect(renderHook(() => useEditorMountOptional()).result.current).toBeNull()
})
