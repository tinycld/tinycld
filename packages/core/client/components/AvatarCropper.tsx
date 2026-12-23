import { useWindowHeight } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { CropEditor } from '@tinycld/core/client/internal/components/avatar/CropEditor'
import type {
    CropEditorHandle,
    CropEditorProps,
} from '@tinycld/core/client/internal/components/avatar/crop-editor-props'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { type CropRect, DEFAULT_CROP } from '@tinycld/core/shared/lib/avatar'
import { type Ref, useRef, useState } from 'react'
import { Text, View } from 'react-native'

export interface AvatarCropperProps {
    /** `uri` of a `PreparedAvatarImage`, or `sourceUrl` of `useAvatarUrl`. Not a thumbnail: the server cut it already. */
    imageUri: string
    /** Read one time. Give the cropper a new `key` for another picture. */
    initialCrop?: CropRect
    /** The shape that the picture has later. `squircle` is for a logo. */
    shape?: 'circle' | 'squircle'
    onCommit: (crop: CropRect) => void
    onCancel: () => void
}

/**
 * Sets the part of a picture that `Avatar` shows. It writes no new picture. It is the content of a `Dialog`, and brings
 * the footer with the buttons. Do not put it in `Dialog.Body`, which scrolls and would take the drag.
 *
 *     <Dialog isOpen={isOpen} onClose={close} title="Frame your logo">
 *         <AvatarCropper imageUri={uri} shape="squircle" onCommit={save} onCancel={close} />
 *     </Dialog>
 */
export function AvatarCropper({
    imageUri,
    initialCrop = DEFAULT_CROP,
    shape = 'circle',
    onCommit,
    onCancel,
}: AvatarCropperProps) {
    const editor = useRef<CropEditorHandle>(null)
    const [failedUri, setFailedUri] = useState<string | null>(null)
    const hasFailed = failedUri === imageUri
    const size = useFrameSize()
    const save = () => {
        if (editor.current) onCommit(editor.current.crop())
    }
    return (
        <>
            <View className="items-center gap-3 px-5 pb-5 pt-1">
                <Editor
                    editorRef={editor}
                    hasFailed={hasFailed}
                    imageUri={imageUri}
                    initialCrop={initialCrop}
                    size={size}
                    radius={shape === 'circle' ? size / 2 : size * 0.32}
                    onLoadError={() => setFailedUri(imageUri)}
                />
            </View>
            <Dialog.Footer>
                <Dialog.CancelButton testID="avatar-cropper-cancel" onPress={onCancel} />
                <Dialog.ActionButton
                    testID="avatar-cropper-save"
                    label="Save"
                    onPress={save}
                    isDisabled={hasFailed}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                />
            </Dialog.Footer>
        </>
    )
}

interface EditorProps extends CropEditorProps {
    editorRef: Ref<CropEditorHandle>
    hasFailed: boolean
}

function Editor({ editorRef, hasFailed, ...props }: EditorProps) {
    if (!hasFailed) return <CropEditor ref={editorRef} {...props} />
    return (
        <Text accessibilityRole="alert" className="py-6 text-center text-base text-foreground">
            The picture did not load. Close this dialog and try again.
        </Text>
    )
}

const MAX_SIZE = 260
const MIN_SIZE = 120
/** The parts of the dialog above and below the frame. */
const REST_HEIGHT = 270

/** Nothing here scrolls, so the frame is smaller on a low screen, such as a phone on its side. */
function useFrameSize(): number {
    // A sheet has at most 85% of the height
    const free = useWindowHeight() * 0.85 - REST_HEIGHT
    return Math.round(Math.max(MIN_SIZE, Math.min(MAX_SIZE, free)))
}
