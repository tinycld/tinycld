/** The most bytes of a name that code chooses, such as the name of a package or of a setting. No person types one. */
export const NAME_BYTES = 400

/** The most bytes of the JSON of one setting. Only an owner or an admin writes one, and each user but a guest reads all. */
export const SETTING_BYTES = 64 * 1024

/** The most bytes of the JSON of one preference. Each user writes them. */
export const PREFERENCE_BYTES = 16 * 1024
