import { PackageTermsReview } from '@tinycld/core/client/internal/components/package-terms/PackageTermsReview'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { ClosedApp } from '@tinycld/core/client/internal/components/workspace/ClosedApp'
import { useDeclaredTerms } from '@tinycld/core/client/internal/lib/terms/declared-terms'
import {
    useAppName,
    usePackageTermsList,
} from '@tinycld/core/client/internal/lib/terms/use-package-terms'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'

const FAILURE = { testID: 'pkg-terms-failure', what: 'page' } as const

/** What shows in the place of the package `name` while its terms are not accepted. Only the owner can accept them. */
export function TermsGate({ name }: { name: string }) {
    const { terms } = useDeclaredTerms()
    const { isOwner, isReady, isError, retry } = useCurrentRole()
    const label = useAppName(name)
    if (terms.get(name) === null) {
        return (
            <ClosedApp
                testID="pkg-terms-unreadable"
                text="The terms of this app cannot be read. Tell your administrator."
            />
        )
    }
    if (isOwner) return <TermsOfOwner name={name} />
    if (isError || !isReady) {
        return <LoadingOrFailure {...FAILURE} isError={isError} onRetry={retry} />
    }
    return (
        <ClosedApp
            testID="pkg-terms-waiting"
            text={`Waiting for the owner to accept the terms of ${label}.`}
        />
    )
}

function TermsOfOwner({ name }: { name: string }) {
    const { entries, areDecisionsKnown, isError, retry } = usePackageTermsList()
    const entry = entries.find(candidate => candidate.package === name)
    if (!entry || !areDecisionsKnown) {
        return <LoadingOrFailure {...FAILURE} isError={isError} onRetry={retry} />
    }
    // Without the key, the end of a decision on one app would lead the owner away from the next app
    return <PackageTermsReview key={name} entry={entry} />
}
