import { SetupContinueButton } from '@tinycld/core/client/components/setup/wizard/SetupContinueButton'
import { StepHeading } from '@tinycld/core/client/components/setup/wizard/StepHeading'
import type { SetupStepProps } from '@tinycld/core/client/lib/setup/types'
import { View } from 'react-native'

export default function FeedingStep({ next }: SetupStepProps) {
    return (
        <View>
            <StepHeading title="Feed the stub" lead="The stub is hungry one time each day." />
            <SetupContinueButton onPress={next} />
        </View>
    )
}
