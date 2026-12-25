import { LABEL_NAME_MAX } from '@tinycld/core/shared/internal/lib/label-limits'

/**
 * The longest texts of a row of the classifier, in the units of `String.length`. The model reads both texts, and each use
 * costs money. For the server, and for the form with `isAtMost`: `max` of zod counts in another way.
 */
export const CLASSIFIER_NAME_MAX = LABEL_NAME_MAX
export const CLASSIFIER_ASSIGN_WHEN_MAX = 2000
/** `app` is the name of a package, which has at most 32 characters. */
export const CLASSIFIER_APP_MAX = 32
/**
 * The most rows of a person, or of the organization, for one app. One step holds the rows of 50 persons, and it has
 * 16 MiB. Measured with the longest texts, not Latin: 20 rows fit and 25 do not.
 */
export const CLASSIFIER_LABELS_MAX = 12
