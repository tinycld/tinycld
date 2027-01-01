import { useMailSenders } from '@tinycld/core/client/internal/lib/setup/use-mail-senders'
import { Text, View } from 'react-native'

type Sender = ReturnType<typeof useMailSenders>[number]

function senderText({ label, usesServerMail }: Sender): string {
    const settings = usesServerMail ? 'the settings of this step' : 'its own settings'
    return `${label} sends its messages with ${settings}.`
}

const senderLine = (sender: Sender) => (
    <Text
        key={sender.package}
        testID="setup-mail-sender"
        className="text-base text-muted-foreground"
    >
        {senderText(sender)}
    </Text>
)

/** Which apps use the settings of the step, so that the owner knows what they are for. */
export function MailSenders() {
    const senders = useMailSenders()
    if (senders.length === 0) return null
    const lines = senders.map(senderLine)
    return <View className="mb-6 max-w-[480px] gap-1">{lines}</View>
}
