import { Avatar } from '@tinycld/core/client/components/Avatar'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import {
    CropDialog,
    focusUpload,
    RemoveButton,
    RepositionButton,
    UploadButton,
    type UploadButtonRef,
    usePictureButtonClass,
    useUploadButton,
} from '@tinycld/core/client/internal/components/settings/picture/picture-parts'
import { ColorChoice } from '@tinycld/core/client/internal/components/settings/profile/ColorChoice'
import {
    type Profile,
    useAvatarEditor,
    useProfile,
} from '@tinycld/core/client/internal/components/settings/profile/use-avatar-editor'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { EmojiPicker } from '@tinycld/core/client/ui/emoji-picker'
import { Text, View } from 'react-native'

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
            <CropDialog editor={editor} uploadButton={uploadButton} title="Frame your photo" />
        </SettingsGroup>
    )
}

function statusText({ avatar, avatar_emoji }: Profile, { isReading, isUploading }: Editor): string {
    if (isReading) return 'Reading your photo…'
    if (isUploading) return 'Uploading your photo…'
    if (avatar) return 'Your photo covers the emoji and the color.'
    if (avatar_emoji) return 'Your emoji shows on the color below.'
    return 'Your initials show until you add a photo or an emoji.'
}

interface AvatarButtonsProps {
    editor: Editor
    uploadButton: UploadButtonRef
}

function AvatarButtons({ editor, uploadButton }: AvatarButtonsProps) {
    const className = usePictureButtonClass()
    const remove = () => {
        // The button goes away with the picture
        focusUpload(uploadButton)
        editor.remove()
    }
    return (
        <View className="flex-row flex-wrap gap-2">
            <UploadButton
                buttonRef={uploadButton}
                label="Upload photo"
                isDisabled={editor.isReading}
                className={className}
                onPress={editor.pick}
            />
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
