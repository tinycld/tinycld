import { Avatar } from '@tinycld/core/client/components/Avatar'
import { AvatarCropper } from '@tinycld/core/client/components/AvatarCropper'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { ColorChoice } from '@tinycld/core/client/internal/components/settings/profile/ColorChoice'
import {
    type Profile,
    useAvatarEditor,
    useProfile,
} from '@tinycld/core/client/internal/components/settings/profile/use-avatar-editor'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { EmojiPicker } from '@tinycld/core/client/ui/emoji-picker'
import { type Ref, useRef } from 'react'
import { Text, View, type ViewInstance } from 'react-native'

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
    return (
        <SettingsGroup title="Avatar">
            <View className="gap-5 p-4">
                <View className="flex-row flex-wrap items-center gap-3">
                    <Avatar user={profile} size={96} testID="avatar-preview" />
                    <View className="min-w-[200px] flex-1 gap-2">
                        <AvatarButtons editor={editor} />
                        <Text
                            accessibilityLiveRegion="polite"
                            className="text-sm text-muted-foreground"
                        >
                            {statusText(profile, editor.isUploading)}
                        </Text>
                    </View>
                </View>
                <ColorChoice selected={profile.avatar_color} onSelect={editor.pickColor} />
            </View>
            <CropDialog editor={editor} />
        </SettingsGroup>
    )
}

function statusText({ avatar, avatar_emoji }: Profile, isUploading: boolean): string {
    if (isUploading) return 'Uploading your photo…'
    if (avatar) return 'Your photo covers the emoji and the color.'
    if (avatar_emoji) return 'Your emoji shows on the color below.'
    return 'Your initials show until you add a photo or an emoji.'
}

function AvatarButtons({ editor }: { editor: Editor }) {
    const uploadButton = useRef<ViewInstance>(null)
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
                className={className}
                onPress={editor.reposition}
            />
            <RemoveButton isVisible={editor.canRemove} className={className} onPress={remove} />
        </View>
    )
}

interface PictureButtonProps {
    isVisible: boolean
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

function CropDialog({ editor }: { editor: Editor }) {
    const { id, isOpen, row: picture } = editor.dialog
    if (picture === undefined) return null
    return (
        <Dialog key={id} isOpen={isOpen} onClose={editor.closeDialog} title="Frame your photo">
            <AvatarCropper
                imageUri={picture.uri}
                initialCrop={picture.crop}
                onCommit={editor.saveCrop}
                onCancel={editor.closeDialog}
            />
        </Dialog>
    )
}
