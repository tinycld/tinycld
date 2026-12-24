// The switches of a user for the types of notifications. They are rows of `core/user_preferences`.
//
// A type is off while its row is there, and on without it. So the server asks only which rows are there, and never reads
// a `value`: a user can write a large one, and a job reads those of many users (`server/internal/notify/recipient.ts`).

/** `app` of each of these rows. */
export const SWITCHES_APP = 'notifications'

/** `name` of the row of a type that is off. Its `value` says nothing. */
export const offName = (type: string) => `off:${type}`
