import {
    type StepRefusals,
    useMemberStep,
} from '@tinycld/core/client/internal/lib/members/member-steps'

const REFUSALS: StepRefusals = {
    // The code does not tell which limit it was: 30 in 15 minutes from one client, or three in an hour to one address
    rate_limited: {
        text: 'Too many invites in a short time. Try again in 15 minutes. For the same person, it can take an hour.',
    },
    forbidden: { text: 'Your role does not permit an invite for this person.' },
    not_found: { text: 'This person is not in the organization now.' },
}

/** `useMemberStep` for a call about an invite: a refusal has a text about the invite. */
export const useInviteStep = (refusals: StepRefusals) => useMemberStep({ ...REFUSALS, ...refusals })
