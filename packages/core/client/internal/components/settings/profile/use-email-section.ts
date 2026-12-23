import type { Profile } from '@tinycld/core/client/internal/components/settings/profile/use-profile'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { useAccountStep } from '@tinycld/core/client/lib/auth'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useState } from 'react'

const SEND_VERIFICATION = 'settings.profile.verify-email'

/** The email of the account. */
interface EmailState {
    email: string | null
    isConfirmed: boolean
}

/** It keeps the email at that time: the note is about it, so it goes when the email or its state changes. */
export interface EmailNote extends EmailState {
    text: string
}

export function useEmailSection(profile: Profile) {
    // The type has no value for a reader who may not see the field. In the own row it is there.
    const { email = null, email_verified: isConfirmed = false } = profile
    const { dialog, open, close } = useDialogs<'change', never>('change')
    const [note, setNote] = useState<EmailNote | null>(null)
    const showNote = (text: string) => setNote({ text, email, isConfirmed })

    const accountStep = useAccountStep()
    const verification = useMutation({
        mutationKey: [SEND_VERIFICATION],
        mutationFn: (_address: string) => accountStep(auth => auth.requestEmailVerification()),
        onSuccess: (_data, address) =>
            showNote(`We sent a mail to ${address}. Open the link in it to confirm the address.`),
        onError: showRefusal(SEND_VERIFICATION, {}),
    })

    const isCurrent = note?.email === email && note?.isConfirmed === isConfirmed
    return {
        email,
        isConfirmed,
        dialog,
        note: isCurrent ? note : null,
        openDialog: () => open('change'),
        closeDialog: close,
        onRequested: (address: string) => {
            // The same text for each address: the server does not tell that another account has it
            const effect =
                email === null
                    ? 'The address becomes your email when you open it.'
                    : 'Your email changes when you open it.'
            showNote(`We sent a link to ${address}. ${effect}`)
            close()
        },
        sendVerification: () => {
            // The button stays enabled, because a browser takes the focus from a disabled one
            if (email !== null && !verification.isPending) verification.mutate(email)
        },
    }
}
