/**
 * The most bytes of the JSON text of the definition of a report. Check it before you send a definition: the server parses
 * a larger one before it can refuse it, and that can end in a time limit with no reason.
 *
 * An interim for G120 in FERROBASE-GAPS.md: Ferrobase copies the whole record into and out of each `before` hook, and the
 * hooks have 100 ms. 256 KiB of empty objects passes that time.
 */
export const MOST_DEFINITION_BYTES = 128 * 1024
