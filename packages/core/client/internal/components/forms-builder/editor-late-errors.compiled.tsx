// For `editor-late-errors.test.ts`. The name of the file makes Vitest run the React Compiler on it, as the build of the
// app does on each file.
import { useState } from 'react'
import { Pressable } from 'react-native'
import { Canvas, useEditorCanvasDrag } from './Canvas'
import { InlineError } from './rule-parts'
import { useEditorWithSave } from './use-editor-form'

const CONTEXT = { today: '2026-01-10', userId: 'me' }

interface EditorOfTestProps {
    row: Parameters<typeof useEditorWithSave>[0]
    host: Parameters<typeof useEditorWithSave>[1]
    save: Parameters<typeof useEditorWithSave>[2]
}

export function EditorOfTest({ row, host, save }: EditorOfTestProps) {
    const editor = useEditorWithSave(row, host, save)
    const drag = useEditorCanvasDrag(editor)
    // The compiler can keep these objects while the form in them changes, and the canvas must not need new ones
    const [kept] = useState({ editor, drag })
    return (
        <>
            <Pressable onPress={editor.saveSafely} testID="save" />
            <Canvas editor={kept.editor} context={CONTEXT} drag={kept.drag} />
            <InlineError
                control={editor.form.control}
                name="rules.0.actions.0.value"
                testID="action-error"
            />
        </>
    )
}
