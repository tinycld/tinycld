import { copyText } from '@tinycld/core/client/internal/lib/copy-text'
import type { MemberLink } from '@tinycld/core/client/internal/lib/members/member-steps'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { Check, Copy } from 'lucide-react-native'
import { Text, View } from 'react-native'

interface MemberLinkBoxProps {
    link: MemberLink | null
    /** For whom the link is, and what it does. */
    text: string
    /** The end of the time in which the link works. */
    until: string
    /** The start of the test ids. */
    testID: string
}

/** The link of an invite or of a password reset, to copy. Give it the `expiresAt` of the link as its `key`. */
export function MemberLinkBox({ link, text, until, testID }: MemberLinkBoxProps) {
    const touchTarget = useTouchTarget()
    // The mutation has no link in it: its data and its variables stay in a cache
    const copy = useMutation({ mutationFn: () => copyText(link?.url ?? '') })
    if (link === null) return null
    const copied = copy.isSuccess
    return (
        <View className="gap-3">
            <Text className="text-sm text-foreground">{text}</Text>
            <View className="rounded-lg border border-border bg-surface p-3">
                <Text
                    testID={`${testID}-url`}
                    selectable
                    className="font-mono text-sm text-foreground web:break-all"
                >
                    {link.url}
                </Text>
            </View>
            <View className="flex-row flex-wrap items-center gap-3">
                <Button size="sm" className={touchTarget} onPress={() => copy.mutate()}>
                    <ButtonIcon as={copied ? Check : Copy} />
                    <ButtonText>{copied ? 'Copied' : 'Copy link'}</ButtonText>
                </Button>
                <Text className="text-sm text-muted-foreground">{`Works until ${until}`}</Text>
            </View>
            <MailNote address={link.mailedTo} testID={`${testID}-mailed`} />
        </View>
    )
}

/** The answer of the server does not tell if the mail went out, so the text must not say that it did. */
function MailNote({ address, testID }: { address: string | null; testID: string }) {
    if (address === null) return null
    return (
        <Text testID={testID} className="text-sm text-muted-foreground">
            {`The server also sends the link to ${address}, if it is set up to send email. If no email arrives, send the link yourself.`}
        </Text>
    )
}
