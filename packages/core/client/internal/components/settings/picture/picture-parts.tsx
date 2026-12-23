// The buttons and the dialog that the photo of a user and the logo of the organization have in common.
import {
    AvatarCropper,
    type AvatarCropperProps,
} from '@tinycld/core/client/components/AvatarCropper'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import type {
    FramedPicture,
    PictureEditor,
} from '@tinycld/core/client/internal/components/settings/picture/use-picture-editor'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { type Ref, type RefObject, useEffect, useRef, useState } from 'react'
import { Platform, type ViewInstance } from 'react-native'

export type UploadButtonRef = RefObject<ViewInstance | null>

export function focusUpload(button: UploadButtonRef): void {
    if (button.current) moveFocus(button.current)
}

/** A browser takes the focus from a button that becomes disabled. After a file that is no picture, this gives it back. */
export function useUploadButton({ isReading }: Pick<PictureEditor, 'isReading'>): UploadButtonRef {
    const button = useRef<ViewInstance>(null)
    useEffect(() => {
        if (!isReading || Platform.OS !== 'web') return
        return () => {
            // Not when the user went to another control, or the dialog has the focus
            const hasNoFocus = document.activeElement === document.body
            if (hasNoFocus) focusUpload(button)
        }
    }, [isReading])
    return button
}

/** The class of each button beside the picture: 44 px for a finger. */
export const usePictureButtonClass = () => (useBreakpoint() === 'mobile' ? 'min-h-11' : undefined)

interface UploadButtonProps {
    buttonRef: UploadButtonRef
    label: string
    isDisabled: boolean
    className: string | undefined
    onPress: () => void
}

export function UploadButton({ buttonRef, label, ...props }: UploadButtonProps) {
    return (
        <ServerActionButton
            // The type of the library says that the ref gets the props, and it gets the view
            ref={buttonRef as unknown as Ref<never>}
            testID="avatar-upload"
            variant="outline"
            size="sm"
            {...props}
        >
            <ButtonText>{label}</ButtonText>
        </ServerActionButton>
    )
}

interface PictureButtonProps {
    isVisible: boolean
    isDisabled?: boolean
    className: string | undefined
    onPress: () => void
}

export function RepositionButton({ isVisible, ...props }: PictureButtonProps) {
    if (!isVisible) return null
    return (
        <Button testID="avatar-reposition" variant="outline" size="sm" {...props}>
            <ButtonText>Reposition</ButtonText>
        </Button>
    )
}

export function RemoveButton({ isVisible, ...props }: PictureButtonProps) {
    if (!isVisible) return null
    return (
        <ServerActionButton testID="avatar-remove" variant="outline" size="sm" {...props}>
            <ButtonText>Remove</ButtonText>
        </ServerActionButton>
    )
}

interface CropDialogProps extends Pick<AvatarCropperProps, 'shape'> {
    editor: Pick<PictureEditor, 'dialog' | 'closeDialog' | 'saveCrop'>
    uploadButton: UploadButtonRef
    title: string
}

export function CropDialog(props: CropDialogProps) {
    const { id, row: picture } = props.editor.dialog
    if (picture === undefined) return null
    return <OpenedCropDialog key={id} picture={picture} {...props} />
}

interface OpenedCropDialogProps extends CropDialogProps {
    picture: FramedPicture
}

function OpenedCropDialog({ editor, uploadButton, title, shape, picture }: OpenedCropDialogProps) {
    const { kind, isOpen } = editor.dialog
    const [crop, setCrop] = useState(picture.crop)
    return (
        <Dialog
            isOpen={isOpen}
            onClose={editor.closeDialog}
            title={title}
            // The button was disabled when the dialog of a new picture opened, so the dialog does not know it
            onRestoreFocus={kind === 'new' ? () => focusUpload(uploadButton) : undefined}
        >
            <AvatarCropper
                imageUri={picture.uri}
                initialCrop={crop}
                onCropChange={setCrop}
                shape={shape}
                onCommit={editor.saveCrop}
                onCancel={editor.closeDialog}
            />
        </Dialog>
    )
}
