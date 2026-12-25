import { AvatarCircle } from '@tinycld/core/client/components/Avatar'
import {
    CropDialog,
    focusUpload,
    RemoveButton,
    RepositionButton,
    UploadButton,
    type UploadButtonRef,
    useUploadButton,
} from '@tinycld/core/client/internal/components/settings/picture/picture-parts'
import { SettingsGroup } from '@tinycld/core/client/internal/components/settings/SettingsGroup'
import {
    type LogoEditorProps,
    useLogoEditor,
} from '@tinycld/core/client/internal/components/settings/use-logo-editor'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useAvatarUrl } from '@tinycld/core/client/lib/use-avatar-url'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

const ABOUT =
    'Shows on the sign-in page and in the navigation of the app. With no logo, the initials of the name show.'

interface OrgLogoSectionProps extends LogoEditorProps {
    /** `group` is a box of the settings, and `field` is a field between the others of a form. Both save at once. */
    variant?: 'group' | 'field'
}

const FRAMES = {
    group: { Frame: SettingsGroup, padding: 'p-4', size: 96 },
    field: { Frame: Field, padding: '', size: 72 },
}

function Field({ title, children }: { title: string; children: ReactNode }) {
    return (
        <View className="gap-1.5">
            <Text className="text-sm font-semibold text-foreground">{title}</Text>
            {children}
        </View>
    )
}

/** The logo of the organization. */
export function OrgLogoSection({ variant = 'group', ...props }: OrgLogoSectionProps) {
    const { branding } = props
    const { Frame, padding, size } = FRAMES[variant]
    const editor = useLogoEditor(props)
    const uploadButton = useUploadButton(editor)
    const picture = useAvatarUrl(
        branding && { avatar: branding.logo, avatar_crop: branding.logo_crop }
    )
    return (
        <Frame title="Logo">
            <View className={`flex-row flex-wrap items-center gap-3 ${padding}`}>
                <AvatarCircle
                    user={{ name: branding?.name || 'Organization' }}
                    picture={picture}
                    ground="neutral"
                    size={size}
                    shape="squircle"
                    testID="avatar-preview"
                />
                <View className="min-w-[200px] flex-1 gap-2">
                    <LogoButtons editor={editor} uploadButton={uploadButton} />
                    <Text
                        accessibilityLiveRegion="polite"
                        className="text-sm text-muted-foreground"
                    >
                        {statusText(editor)}
                    </Text>
                </View>
            </View>
            <CropDialog
                editor={editor}
                uploadButton={uploadButton}
                title="Frame your logo"
                shape="squircle"
            />
        </Frame>
    )
}

type Editor = ReturnType<typeof useLogoEditor>

function statusText({ isReading, isUploading, canTryAgain }: Editor): string {
    if (isReading) return 'Reading your logo…'
    if (isUploading) return 'Uploading your logo…'
    if (canTryAgain) return 'Your new logo is not saved.'
    return ABOUT
}

interface LogoButtonsProps {
    editor: Editor
    uploadButton: UploadButtonRef
}

function LogoButtons({ editor, uploadButton }: LogoButtonsProps) {
    const className = useTouchTarget()
    /** For a button that goes away with its press. */
    const andFocusUpload = (action: () => void) => () => {
        focusUpload(uploadButton)
        action()
    }
    return (
        <View className="flex-row flex-wrap gap-2">
            <UploadButton
                buttonRef={uploadButton}
                label="Upload logo"
                isDisabled={editor.isReading}
                className={className}
                onPress={editor.pick}
            />
            <TryAgainButton
                isVisible={editor.canTryAgain}
                className={className}
                onPress={andFocusUpload(editor.tryAgain)}
            />
            <RepositionButton
                isVisible={editor.canReposition}
                // The dialog of the new logo would take the place of this one
                isDisabled={editor.isReading}
                className={className}
                onPress={editor.reposition}
            />
            <RemoveButton
                isVisible={editor.canRemove}
                className={className}
                onPress={andFocusUpload(editor.remove)}
            />
        </View>
    )
}

interface TryAgainButtonProps {
    isVisible: boolean
    className: string
    onPress: () => void
}

function TryAgainButton({ isVisible, ...props }: TryAgainButtonProps) {
    if (!isVisible) return null
    return (
        <ServerActionButton testID="logo-try-again" variant="outline" size="sm" {...props}>
            <ButtonText>Try again</ButtonText>
        </ServerActionButton>
    )
}
