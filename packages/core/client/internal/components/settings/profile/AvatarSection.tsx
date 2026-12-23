import { Avatar } from '@tinycld/core/client/components/Avatar'
import { AvatarCropper } from '@tinycld/core/client/components/AvatarCropper'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { ColorChoice } from '@tinycld/core/client/internal/components/settings/profile/ColorChoice'
import {
    type FramedPicture,
    type Profile,
    useAvatarEditor,
    useProfile,
} from '@tinycld/core/client/internal/components/settings/profile/use-avatar-editor'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { EmojiPicker } from '@tinycld/core/client/ui/emoji-picker'
import { type Ref, type RefObject, useEffect, useRef, useState } from 'react'
import { Platform, Text, View, type ViewInstance } from 'react-native'

/** The picture, the emoji and the color of the signed-in user. */
export function AvatarSection() {
    const { profile, isReady, isError } = useProfile()
    if (profile) return <AvatarEditor profile={profile} />
    if (isReady || isError) return <ListMessage text="Your profile did not load." />
    return null
}

type Editor = ReturnType<typeof useAvatarEditor>

function AvatarEditor({ profile }: { profile: Profile }) {
    const editor = useAvatarEditor(profile)
    const uploadButton = useUploadButton(editor)
    return (
        <SettingsGroup title="Avatar">
            <View className="gap-5 p-4">
                <View className="flex-row flex-wrap items-center gap-3">
                    <Avatar user={profile} size={96} testID="avatar-preview" />
                    <View className="min-w-[200px] flex-1 gap-2">
                        <AvatarButtons editor={editor} uploadButton={uploadButton} />
                        <Text
                            accessibilityLiveRegion="polite"
                            className="text-sm text-muted-foreground"
                        >
                            {statusText(profile, editor)}
                        </Text>
                    </View>
                </View>
                <ColorChoice selected={profile.avatar_color} onSelect={editor.pickColor} />
            </View>
            <CropDialog editor={editor} uploadButton={uploadButton} />
        </SettingsGroup>
    )
}

type UploadButton = RefObject<ViewInstance | null>

/** A browser takes the focus from a button that becomes disabled. After a file that is no picture, this gives it back. */
function useUploadButton({ isReading }: Editor): UploadButton {
    const button = useRef<ViewInstance>(null)
    useEffect(() => {
        if (!isReading || Platform.OS !== 'web') return
        return () => {
            // Not when the user went to another control, or the dialog has the focus
            const hasNoFocus = document.activeElement === document.body
            if (hasNoFocus && button.current) moveFocus(button.current)
        }
    }, [isReading])
    return button
}

function statusText({ avatar, avatar_emoji }: Profile, { isReading, isUploading }: Editor): string {
    if (isReading) return 'Reading your photo…'
    if (isUploading) return 'Uploading your photo…'
    if (avatar) return 'Your photo covers the emoji and the color.'
    if (avatar_emoji) return 'Your emoji shows on the color below.'
    return 'Your initials show until you add a photo or an emoji.'
}

interface EditorPartProps {
    editor: Editor
    uploadButton: UploadButton
}

function AvatarButtons({ editor, uploadButton }: EditorPartProps) {
    // 44 px for a finger
    const className = useBreakpoint() === 'mobile' ? 'min-h-11' : undefined
    const remove = () => {
        // The button goes away with the picture
        if (uploadButton.current) moveFocus(uploadButton.current)
        editor.remove()
    }
    return (
        <View className="flex-row flex-wrap gap-2">
            <ServerActionButton
                // The type of the library says that the ref gets the props, and it gets the view
                ref={uploadButton as unknown as Ref<never>}
                testID="avatar-upload"
                variant="outline"
                size="sm"
                className={className}
                isDisabled={editor.isReading}
                onPress={editor.pickPhoto}
            >
                <ButtonText>Upload photo</ButtonText>
            </ServerActionButton>
            <EmojiPicker
                title="Choose an emoji"
                onPick={editor.pickEmoji}
                trigger={
                    <ServerActionButton
                        testID="avatar-choose-emoji"
                        variant="outline"
                        size="sm"
                        className={className}
                    >
                        <ButtonText>Choose emoji</ButtonText>
                    </ServerActionButton>
                }
            />
            <RepositionButton
                isVisible={editor.canReposition}
                // The dialog of the new photo would take the place of this one
                isDisabled={editor.isReading}
                className={className}
                onPress={editor.reposition}
            />
            <RemoveButton isVisible={editor.canRemove} className={className} onPress={remove} />
        </View>
    )
}

interface PictureButtonProps {
    isVisible: boolean
    isDisabled?: boolean
    className: string | undefined
    onPress: () => void
}

function RepositionButton({ isVisible, ...props }: PictureButtonProps) {
    if (!isVisible) return null
    return (
        <Button testID="avatar-reposition" variant="outline" size="sm" {...props}>
            <ButtonText>Reposition</ButtonText>
        </Button>
    )
}

function RemoveButton({ isVisible, ...props }: PictureButtonProps) {
    if (!isVisible) return null
    return (
        <ServerActionButton testID="avatar-remove" variant="outline" size="sm" {...props}>
            <ButtonText>Remove</ButtonText>
        </ServerActionButton>
    )
}

function CropDialog(props: EditorPartProps) {
    const { id, row: picture } = props.editor.dialog
    if (picture === undefined) return null
    return <OpenedCropDialog key={id} picture={picture} {...props} />
}

interface OpenedCropDialogProps extends EditorPartProps {
    picture: FramedPicture
}

function OpenedCropDialog({ editor, uploadButton, picture }: OpenedCropDialogProps) {
    const { kind, isOpen } = editor.dialog
    const [crop, setCrop] = useState(picture.crop)
    const focusUpload = () => {
        if (uploadButton.current) moveFocus(uploadButton.current)
    }
    return (
        <Dialog
            isOpen={isOpen}
            onClose={editor.closeDialog}
            title="Frame your photo"
            // The button was disabled when the dialog of a new photo opened, so the dialog does not know it
            onRestoreFocus={kind === 'new' ? focusUpload : undefined}
        >
            <AvatarCropper
                imageUri={picture.uri}
                initialCrop={crop}
                onCropChange={setCrop}
                onCommit={editor.saveCrop}
                onCancel={editor.closeDialog}
            />
        </Dialog>
    )
}
