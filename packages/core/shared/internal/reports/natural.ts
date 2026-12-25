import { natural } from '@ferrobase/client/text'

/**
 * The key that sorts a text by the numbers in it: `A-2` comes before `A-10`, and `A-02` and `a-2` have one key. The SQL
 * function `natural` gives the same key. Compare two keys by their UTF-8 bytes, as SQLite does.
 */
export const naturalKey = (text: string): string => natural(text) ?? ''
