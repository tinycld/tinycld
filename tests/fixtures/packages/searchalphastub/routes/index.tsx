import { ContactSuggestions } from '@tinycld/core/client/components/ContactSuggestions'
import type { ContactSuggestion } from '@tinycld/core/client/lib/contact-suggestions/types'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import { useState } from 'react'
import { Text, View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

const toLine = ({ id, name, email }: ContactSuggestion) => (
    <Text key={id} testID="contact-suggestion" className="text-foreground">
        {`${name} <${email}>`}
    </Text>
)

function toList(found: readonly ContactSuggestion[]) {
    const lines = found.map(toLine)
    return <View>{lines}</View>
}

/** Also has a recipient field, for the spec of the contact suggestions. */
export default function Landing() {
    const [text, setText] = useState('')
    return (
        <View className="gap-4 p-4">
            <Text testID="searchalphastub-landing" className="text-foreground">
                Search Alpha landing
            </Text>
            <PlainInput
                className="rounded-lg border border-border p-3 text-foreground"
                accessibilityLabel="Recipient"
                value={text}
                onChangeText={setText}
            />
            <ContactSuggestions text={text}>{toList}</ContactSuggestions>
        </View>
    )
}
