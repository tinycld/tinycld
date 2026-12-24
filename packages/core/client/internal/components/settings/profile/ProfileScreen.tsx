import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { AvatarSection } from '@tinycld/core/client/internal/components/settings/profile/AvatarSection'
import { EmailSection } from '@tinycld/core/client/internal/components/settings/profile/EmailSection'
import { NameSection } from '@tinycld/core/client/internal/components/settings/profile/NameSection'
import { useProfile } from '@tinycld/core/client/internal/components/settings/profile/use-profile'

/** What other people see of the signed-in user, and the email of the account. */
export function ProfileScreen() {
    return (
        <CoreSettingsScreen id="account-profile" title="Profile" help="core:profile">
            <ProfileSections />
        </CoreSettingsScreen>
    )
}

function ProfileSections() {
    const { profile, isReady, isError } = useProfile()
    if (profile) {
        return (
            <>
                <AvatarSection profile={profile} />
                <NameSection profile={profile} />
                <EmailSection profile={profile} />
            </>
        )
    }
    if (isReady || isError) return <ListMessage text="Your profile did not load." />
    return null
}
