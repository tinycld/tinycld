import { LabelManagerPanel } from '@tinycld/core/client/internal/components/labels/LabelManagerPanel'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { useState } from 'react'
import { View } from 'react-native'

interface LabelManagerDialogProps {
    isVisible: boolean
    onClose: () => void
}

/** The labels of the settings in a dialog, for a screen that puts labels on its records. */
export function LabelManagerDialog({ isVisible, onClose }: LabelManagerDialogProps) {
    return (
        <Dialog isOpen={isVisible} onClose={onClose} title="Labels" size="md">
            <PanelBox />
        </Dialog>
    )
}

/** Before the list knows its height. */
const FIRST_HEIGHT = 240

/** As high as the labels, up to the height that the dialog permits. A virtual list alone would have no height. */
function PanelBox() {
    const [height, setHeight] = useState(FIRST_HEIGHT)
    return (
        // With the padding of the list, as wide as the padding of the title
        <View className="shrink px-1" style={{ height }}>
            <LabelManagerPanel onHeight={setHeight} />
        </View>
    )
}
