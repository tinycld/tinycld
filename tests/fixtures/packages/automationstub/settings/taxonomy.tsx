import type { Connection } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { TaxonomyEditor } from '@tinycld/core/client/components/classifier/TaxonomyEditor'
import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import type { TaxonomyPreset } from '@tinycld/core/client/lib/classifier/taxonomy-schema'
import { useClassifierAvailable } from '@tinycld/core/client/lib/classifier/use-classifier-available'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'
import type { Rpc } from '../ferrobase-rpc'

const PRESETS: readonly TaxonomyPreset[] = [
    {
        id: 'sizes',
        label: 'Sizes',
        rows: [
            { name: 'Small', assignWhen: 'It fits in a hand.', autoAction: false },
            { name: 'Large', assignWhen: 'It does not fit in a hand.', autoAction: false },
            { name: 'Broken', assignWhen: 'It does not work.', autoAction: true },
        ],
    },
]

/** Each user has a list of labels of their own. */
export default function TaxonomySettings() {
    return (
        <KeyboardScrollView contentContainerClassName="p-4">
            <View className="w-full max-w-[640px] gap-6 self-center">
                <ClassifierState />
                <TaxonomyEditor
                    app="automationstub"
                    scope="personal"
                    presets={PRESETS}
                    autoActionLabel="Put the gizmo away"
                    isVisible
                    testID="gizmo-labels"
                />
                <AddGizmo />
            </View>
        </KeyboardScrollView>
    )
}

function ClassifierState() {
    const { available, isKnown } = useClassifierAvailable()
    if (!isKnown) return null
    const text = available
        ? 'New gizmos get a label.'
        : 'The classifier is off, so no gizmo gets a label.'
    return (
        <Text className="text-sm text-muted-foreground" testID="gizmo-classifier">
            {text}
        </Text>
    )
}

/** The specs start the triggers with it. */
function AddGizmo() {
    const connection = useFerrobase().connection as Connection<Rpc>
    const { mutate, isPending, isSuccess } = useMutation({
        mutationFn: () => connection.call('automationstub.addGizmo', { title: 'A new gizmo' }),
    })
    return (
        <View className="flex-row items-center gap-3">
            <ServerActionButton
                variant="outline"
                onPress={() => mutate()}
                isDisabled={isPending}
                testID="gizmo-add"
            >
                <ButtonText>Add a gizmo</ButtonText>
            </ServerActionButton>
            <View accessibilityLiveRegion="polite">
                <GizmoAdded isVisible={isSuccess} />
            </View>
        </View>
    )
}

function GizmoAdded({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-sm text-foreground">The gizmo is there.</Text>
}
