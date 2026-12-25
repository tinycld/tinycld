// The time that all parts of core have together in the delete of a user.
//
// All offboard hooks of a delete have 5 s together: those of core and those of the packages. After that, Ferrobase ends the
// delete with `offboard_failed`, which gives the person no reason. So core stops itself earlier, with a text.
//
// THE START is the start of the `hooks.offboard` of core, and not of the delete. The rest of the 5 s is for the packages.
// Before our start, the `hooks.offboard.before` of every package run, and the `hooks.offboard` of those with a name before
// `core`, such as `alpha`. They use the same 5 s, and core cannot see their time. The packages with a name after `core` get
// what is left: 1.5 s when core uses all its time and no other hook used any. When the hooks of the packages use more than
// the rest, the delete can still end with `offboard_failed`. A start in the `hooks.offboard.before` of core would be wrong:
// between the two, Ferrobase writes the new owner in the marked fields. That time is no part of the 5 s and has no limit,
// so nobody could delete a person with very many records.

import { type OffboardContext, reject } from 'ferrobase:server'

/** In ms. */
const TIME = 3_500

// Each part can use the time, so the texts name no cause. They name what a person can delete. With a new owner, the reports
// move before our start, so fewer reports do not help. Nobody can delete a shipped report, so with no new owner the text
// also names that way. In a delete of the own account nobody can choose a new owner, so that text says who can
const OTHER =
    'The server needed too much time to hand over all that this person owns. Try again. If it fails again, first delete some of the rules of the organization that run as this person in Settings → Rules → Organization'
const TEXTS = {
    own: (remover: string) =>
        `The server needed too much time to hand over all that you own. Try again. If it fails again, first delete some of your rules of the organization in Settings → Rules → Organization, or ask ${remover} to remove your account and to give your work to another person.`,
    withHeir: `${OTHER}.`,
    noHeir: `${OTHER}, and some of the published reports of this person. When there are many reports, it also helps to choose a person who gets the work.`,
}

export interface OffboardDeadline {
    /** The time that is left for all parts of core together, in ms. Never below 0. */
    left(): number
    /** Refuses the delete when no time is left, with a text for the person. Call it after each piece of work. */
    check(): void
}

interface Leave extends Pick<OffboardContext, 'to'> {
    /** Who can remove the own account (`removerOf`), and null for the delete of another person. */
    remover: string | null
}

/** Call it one time, at the start of the `hooks.offboard` of core, and give it to each part. */
export function offboardDeadline({ remover, to }: Leave): OffboardDeadline {
    const end = Date.now() + TIME
    const left = () => Math.max(0, end - Date.now())
    const ofOther = to === null ? TEXTS.noHeir : TEXTS.withHeir
    const text = remover === null ? ofOther : TEXTS.own(remover)
    return {
        left,
        check() {
            if (left() === 0) throw reject('too_much_work', text)
        },
    }
}
