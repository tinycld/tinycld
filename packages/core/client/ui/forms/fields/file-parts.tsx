// What the file fields of a record and of a new one have in common: a row for each file, the button that picks, and the
// status of an upload.
import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type ReactNode, type Ref, useRef } from 'react'
import { Platform, Pressable, Text, View, type ViewInstance } from 'react-native'

// The picker filters by MIME type; `sendFiles` and the server check extension entries
export function mimeTypesOf(accept: string[]): string[] | undefined {
    const types = accept.filter(a => a.includes('/'))
    return types.length ? types : undefined
}

export function showPickerFailure(error: unknown) {
    log.error('core.forms.pick', error)
    useToastStore.getState().addToast({
        title: 'The file could not be added',
        body: errorToString(error),
        variant: 'error',
        duration: 5000,
    })
}

/** The button that picks, which takes the focus when a row with the focus goes. */
export function usePickButton() {
    const button = useRef<ViewInstance>(null)
    const focus = () => {
        if (button.current) moveFocus(button.current)
    }
    return { button, focus }
}

interface PickButtonProps {
    buttonRef: ReturnType<typeof usePickButton>['button']
    isVisible?: boolean
    isDisabled: boolean | undefined
    multiple: boolean
    onPress: () => void
    testID: string
    accessibilityLabel?: string
}

export function PickButton({ buttonRef, isVisible = true, multiple, ...props }: PickButtonProps) {
    const target = useFingerTarget()
    if (!isVisible) return null
    const { isDisabled, onPress, testID, accessibilityLabel: label } = props
    const action = multiple ? 'Add files' : 'Choose file'
    return (
        <Button
            // The type of the library says that the ref gets the props, and it gets the view
            ref={buttonRef as unknown as Ref<never>}
            variant="outline"
            size="sm"
            className={`self-start ${target}`}
            onPress={onPress}
            isDisabled={isDisabled}
            testID={testID}
            // The action first, as the words that show, and then the field: a page can have many of these buttons
            accessibilityLabel={label === undefined ? action : `${action}, ${label}`}
        >
            <ButtonText>{action}</ButtonText>
        </Button>
    )
}

interface FileRowProps {
    name: string
    testID: string
    /** With none, the file is not stored yet and does not open. */
    onOpen?: () => void
    /** With none, the field cannot be changed now. */
    onRemove?: () => void
    thumbnail?: ReactNode
}

export function FileRow({ name, testID, onOpen, onRemove, thumbnail }: FileRowProps) {
    return (
        <View className="flex-row items-center gap-2 py-1">
            {thumbnail}
            <FileName name={name} onOpen={onOpen} testID={testID} />
            <RemoveFile name={name} onRemove={onRemove} testID={testID} />
        </View>
    )
}

function FileName({ name, onOpen, testID }: Pick<FileRowProps, 'name' | 'onOpen' | 'testID'>) {
    const target = useFingerTarget()
    if (!onOpen)
        return (
            <Text className="text-foreground flex-1 min-w-0" numberOfLines={1}>
                {name}
            </Text>
        )
    return (
        <View className="flex-1 min-w-0 items-start">
            <Pressable
                onPress={onOpen}
                accessibilityRole="button"
                accessibilityLabel={`Open ${name}`}
                testID={`${testID}-open`}
                className={`max-w-full ${target}`}
            >
                <Text className="text-link" numberOfLines={1}>
                    {name}
                </Text>
            </Pressable>
        </View>
    )
}

function RemoveFile({
    name,
    onRemove,
    testID,
}: Pick<FileRowProps, 'name' | 'onRemove' | 'testID'>) {
    const target = useFingerTarget()
    if (!onRemove) return null
    return (
        <Pressable
            onPress={onRemove}
            accessibilityRole="button"
            accessibilityLabel={`Remove ${name}`}
            testID={`${testID}-remove`}
            className={target}
        >
            <Text className="text-muted-foreground">Remove</Text>
        </Pressable>
    )
}

interface UploadStatusProps {
    isVisible: boolean
    /** The part of the bytes that went out, 0 to 1. */
    part: number
    label: string
    onCancel?: () => void
    testID: string
}

/** A bar and Cancel on web. A native upload tells nothing until it ends (G20). */
export function UploadStatus({ isVisible, part, label, onCancel, testID }: UploadStatusProps) {
    const target = useFingerTarget()
    if (!isVisible) return null
    if (Platform.OS !== 'web') return <Text className="text-muted-foreground py-1">Uploading…</Text>
    const percent = Math.round(part * 100)
    return (
        <View className="flex-row items-center gap-3 py-1">
            <View
                role="progressbar"
                aria-label={`Upload of ${label}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                className="flex-1 h-1.5 rounded-full bg-border overflow-hidden"
            >
                <View className="h-full bg-primary" style={{ width: `${percent}%` }} />
            </View>
            <CancelUpload onCancel={onCancel} testID={testID} className={target} />
        </View>
    )
}

function CancelUpload({
    onCancel,
    testID,
    className,
}: {
    onCancel?: () => void
    testID: string
    className: string
}) {
    if (!onCancel) return null
    return (
        <Button variant="ghost" size="sm" onPress={onCancel} testID={testID} className={className}>
            <ButtonText>Cancel</ButtonText>
        </Button>
    )
}
