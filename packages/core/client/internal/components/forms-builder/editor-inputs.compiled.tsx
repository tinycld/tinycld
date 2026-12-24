// For `editor-inputs.test.ts`. The name of the file makes Vitest run the React Compiler on it, as the build of the app
// does on each file.
import { OverlayProvider } from '@tinycld/core/client/ui/overlay/host'
import { FieldProperties } from './FieldProperties'
import { useEditorWithSave } from './use-editor-form'

export type TestEditor = ReturnType<typeof useEditorWithSave>

interface EditorInputsProps {
    row: Parameters<typeof useEditorWithSave>[0]
    host: Parameters<typeof useEditorWithSave>[1]
    save: Parameters<typeof useEditorWithSave>[2]
    /** The field whose properties are on the screen. */
    fieldKey: string
    onRender: (editor: TestEditor) => void
}

export function EditorInputs({ row, host, save, fieldKey, onRender }: EditorInputsProps) {
    const editor = useEditorWithSave(row, host, save)
    onRender(editor)
    return (
        <OverlayProvider>
            <FieldProperties editor={editor} fieldKey={fieldKey} />
        </OverlayProvider>
    )
}
