const DAY = 24 * 60 * 60 * 1000

/** The submissions of a publication that are past its days at `now`. */
export const oldOf = (publication: string, retentionDays: number, now: number) => ({
    publication: { _eq: publication },
    created: { _lt: now - retentionDays * DAY },
})
