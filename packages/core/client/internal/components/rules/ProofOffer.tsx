// The switch for the proof of work is on the Publish tab of the form, behind the builder, and from the rules of the
// settings it is not there at all. So the refusal that asks for it has a button here, and the draft stays.
import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import { useProofOfWork } from '@tinycld/core/client/internal/lib/web-forms/use-publication'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { Text } from 'react-native'

interface ProofOfferProps {
    /** The form of the rule, when the last save was refused for the proof. */
    formId: string | null
}

export function ProofOffer({ formId }: ProofOfferProps) {
    if (formId === null) return null
    return <Offer formId={formId} />
}

function Offer({ formId }: { formId: string }) {
    const proof = useProofOfWork(formId)
    const target = useFingerTarget()
    if (proof.isOn) {
        return <Text className="text-sm text-foreground">The proof is on. Save the rule.</Text>
    }
    if (!proof.canTurnOn) return null
    return (
        <ServerActionButton
            variant="outline"
            size="sm"
            className={`self-start ${target}`}
            isDisabled={proof.isTurningOn}
            onPress={proof.turnOn}
            testID="rule-builder-turn-on-pow"
        >
            <ButtonText>Turn on the proof for this form</ButtonText>
        </ServerActionButton>
    )
}
