import { CropEditor } from '@tinycld/core/client/internal/components/avatar/CropEditor'
import type {
    CropEditorHandle,
    CropEditorProps,
} from '@tinycld/core/client/internal/components/avatar/crop-editor-props'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import { type CropRect, DEFAULT_CROP } from '@tinycld/core/shared/lib/avatar'
import { type Ref, useRef, useState } from 'react'
import { type LayoutChangeEvent, Text, View } from 'react-native'

export interface AvatarCropperProps {
    /**
     * `uri` of a `PreparedAvatarImage`, or `sourceUrl` of `useAvatarUrl`. Not a thumbnail: it is small, and the server can
     * have cut it. The crop gets its `aspect` from this picture.
     */
    imageUri: string
    /** Read one time. Give the cropper a new `key` for another picture. */
    initialCrop?: CropRect
    /**
     * Runs after each move. A turn of the phone does not need it: an open dialog keeps its form and its content. With
     * the crop above the `Dialog`, and given back as `initialCrop`, the frame also stays if the content mounts again.
     */
    onCropChange?: (crop: CropRect) => void
    /** The shape that the picture has later. `squircle` is for a logo. */
    shape?: 'circle' | 'squircle'
    onCommit: (crop: CropRect) => void
    onCancel: () => void
}

/**
 * Sets the part of a picture that `Avatar` shows. It writes no new picture. It is the content of a `Dialog`, and brings
 * the footer with the buttons. Do not put it in `Dialog.Body`, which scrolls and would take the drag.
 *
 *     const [crop, setCrop] = useState(DEFAULT_CROP)
 *     <Dialog isOpen={isOpen} onClose={close} title="Frame your logo">
 *         <AvatarCropper
 *             imageUri={uri}
 *             initialCrop={crop}
 *             onCropChange={setCrop}
 *             shape="squircle"
 *             onCommit={save}
 *             onCancel={close}
 *         />
 *     </Dialog>
 */
export function AvatarCropper({
    imageUri,
    initialCrop = DEFAULT_CROP,
    onCropChange,
    shape = 'circle',
    onCommit,
    onCancel,
}: AvatarCropperProps) {
    const editor = useRef<CropEditorHandle>(null)
    const [failedUri, setFailedUri] = useState<string | null>(null)
    const hasFailed = failedUri === imageUri
    const { size, isLow, onLayout, onFrameAreaLayout } = useFrameSize()
    const save = () => {
        if (editor.current) onCommit(editor.current.crop())
    }
    return (
        <>
            <View
                onLayout={onLayout}
                className={`shrink overflow-hidden px-5 pt-1 ${isLow ? 'pb-2' : 'pb-5'}`}
                style={hasFailed ? undefined : FULL_HEIGHT}
            >
                <Editor
                    editorRef={editor}
                    hasFailed={hasFailed}
                    imageUri={imageUri}
                    initialCrop={initialCrop}
                    onCropChange={onCropChange}
                    isLow={isLow}
                    size={size}
                    radius={shape === 'circle' ? size / 2 : size * 0.32}
                    onFrameAreaLayout={onFrameAreaLayout}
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
/** The height with the largest frame. The dialog gives less when it is as tall as the screen permits. */
const FULL_HEIGHT = { height: 376, minHeight: 0 }
/** Below this height, the controls go beside the frame, which is then larger than above them. */
const LOW_HEIGHT = 270

/**
 * Nothing here scrolls, so the frame takes the room that the dialog has. That is measured: a sheet is as tall as a part
 * of its host, which is smaller than the window.
 */
function useFrameSize() {
    const [size, setSize] = useState(MAX_SIZE)
    const [isLow, setIsLow] = useState(false)
    return {
        size,
        isLow,
        onLayout: ({ nativeEvent }: LayoutChangeEvent) =>
            setIsLow(nativeEvent.layout.height < LOW_HEIGHT),
        onFrameAreaLayout: ({ nativeEvent }: LayoutChangeEvent) => {
            const { width, height } = nativeEvent.layout
            const free = Math.floor(Math.min(MAX_SIZE, width, height))
            // 0 is a view that is not on the screen
            if (free > 0) setSize(free)
        },
    }
}
