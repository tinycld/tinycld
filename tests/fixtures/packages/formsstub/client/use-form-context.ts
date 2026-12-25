import { useAuth } from '@tinycld/core/client/lib/auth'
import { toDateString } from '@tinycld/core/shared/lib/dates'

/** What the rules of a form can read, beside its values. */
export function useFormContext() {
    const { user } = useAuth()
    return { today: toDateString(new Date()), userId: user.id }
}
