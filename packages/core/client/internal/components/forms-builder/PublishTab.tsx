import { HelpIcon } from '@tinycld/core/client/components/help/HelpIcon'
import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import type { usePublication } from '@tinycld/core/client/internal/lib/web-forms/use-publication'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { NumberInput, TextInput, Toggle } from '@tinycld/core/client/ui/form'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { DestinationsSection } from './DestinationsSection'
import { PublishErrors } from './PublishErrors'

type Publication = ReturnType<typeof usePublication>

interface EmbedCodeProps {
    code: string | null
    isCopied: boolean
    onCopy: () => void
    onRegenerate: () => void
}

function EmbedCode({ code, isCopied, onCopy, onRegenerate }: EmbedCodeProps) {
    const target = useFingerTarget()
    if (!code) return <Text className="text-muted-foreground">Save to get the embed code.</Text>
    return (
        <View className="gap-2">
            <Text className="text-foreground font-medium">Embed code</Text>
            <Text
                selectable
                className="text-foreground bg-muted rounded-md p-2 font-mono text-xs"
                testID="web-form-embed-code"
            >
                {code}
            </Text>
            <Text className="text-muted-foreground text-xs">
                Other sites cannot show a form yet.
            </Text>
            <View className="flex-row flex-wrap gap-2">
                <Button size="sm" className={target} onPress={onCopy} testID="web-form-copy">
                    <ButtonText>{isCopied ? 'Copied' : 'Copy embed code'}</ButtonText>
                </Button>
                <Button
                    size="sm"
                    variant="outline"
                    className={target}
                    onPress={onRegenerate}
                    testID="web-form-regenerate"
                >
                    <ButtonText>Regenerate link</ButtonText>
                </Button>
            </View>
        </View>
    )
}

function useRegenerate(p: Publication) {
    // Whether the regenerate confirm is open: local UI state.
    const [isConfirming, setIsConfirming] = useState(false)
    return {
        isConfirming,
        ask: () => setIsConfirming(true),
        cancel: () => setIsConfirming(false),
        confirm: () => {
            setIsConfirming(false)
            p.regenerate()
        },
    }
}

interface PublishTabProps {
    formId: string
    formName: string
    publication: Publication
    isVisible: boolean
}

// The editor holds the publication, so that what is typed here stays when another tab shows
export function PublishTab({ isVisible, ...props }: PublishTabProps) {
    if (!isVisible) return null
    return <PublishPanel {...props} />
}

function PublishPanel({ formId, formName, publication: p }: Omit<PublishTabProps, 'isVisible'>) {
    const regenerate = useRegenerate(p)
    const target = useFingerTarget()
    const { control } = p.form
    const powHint = p.powAvailable
        ? "The visitor's browser does about one second of work before it sends. Stops bulk spam."
        : 'Needs this server on https.'
    return (
        <View className="gap-4 max-w-2xl pb-6" testID="web-form-publish">
            <View className="flex-row items-center gap-1">
                <Text className="text-foreground text-lg font-semibold">Publish</Text>
                <HelpIcon topic="core:forms" />
            </View>
            <PublishErrors control={control} />
            <Toggle
                control={control}
                name="enabled"
                label="Accept submissions"
                testID="web-form-enabled"
            />
            <TextInput
                control={control}
                name="allowedDomains"
                label="Websites that may show this form"
                hint="Other sites only, space separated, e.g. https://example.com. Leave empty to allow any website."
                autoCapitalize="none"
                testID="web-form-domains"
            />
            <Toggle
                control={control}
                name="requirePow"
                label="Ask the browser to prove it is not a bot"
                hint={powHint}
                disabled={!p.powAvailable}
                testID="web-form-pow"
            />
            <TextInput
                control={control}
                name="confirmation"
                label="Message after sending"
                multiline
                testID="web-form-confirmation-input"
            />
            <NumberInput
                control={control}
                name="retentionDays"
                label="Keep submissions for (days)"
                min={1}
                max={3650}
                testID="web-form-retention"
            />
            <NumberInput
                control={control}
                name="maxUploadMb"
                label="Largest upload for each submission (MB)"
                min={1}
                max={100}
                testID="web-form-max-upload"
            />
            <Button
                onPress={p.save}
                isDisabled={p.isSaving || !p.canSave}
                className={`self-start ${target}`}
                testID="web-form-save"
            >
                <ButtonText>{p.isSaving ? 'Saving…' : 'Save'}</ButtonText>
            </Button>
            <EmbedCode
                code={p.embed}
                isCopied={p.isCopied}
                onCopy={p.copy}
                onRegenerate={regenerate.ask}
            />
            <DestinationsSection formId={formId} formName={formName} />
            <ConfirmDialog
                isOpen={regenerate.isConfirming}
                title="Regenerate the link?"
                message="Every page that embeds the current code stops showing the form. You must paste the new code on those pages."
                confirmLabel="Regenerate"
                onConfirm={regenerate.confirm}
                onClose={regenerate.cancel}
            />
        </View>
    )
}
