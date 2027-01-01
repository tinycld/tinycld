import { plainSteps } from '@tinycld/core/server/internal/text/plain'
import { atOnce, inTurns } from '@tinycld/core/server/internal/text/turns'

// No other file of core imports this: only the package that calls it pays the memory of the HTML parser

export {
    type HtmlLimitCode,
    HtmlLimitError,
    MAX_DEPTH,
    MAX_HTML_LENGTH,
    MAX_NODES,
} from '@tinycld/core/server/internal/text/parse'

/**
 * The longest text that `plainText` reads with no timer, so that a hook, which has 100 ms, can call it. One such text
 * takes about half of that time on a slow server, so a hook reads one. Two texts of this length can pass the limit.
 */
export const MAX_HTML_LENGTH_IN_HOOK = 8000

/**
 * The text of an HTML fragment, for a search index or an excerpt: its entities are decoded, and each run of white space is
 * one space. It is not HTML: escape it where you put it into HTML.
 *
 * It throws `HtmlLimitError` for a text over `MAX_HTML_LENGTH`, `MAX_NODES` or `MAX_DEPTH`.
 *
 * **In a hook that runs in the write, a transaction or a seed, call it only for a text of at most
 * `MAX_HTML_LENGTH_IN_HOOK`.** A longer text can take longer than one turn of a call, so its work ends the turn at short
 * intervals with a timer, and timers do not work there. Read it in a route, an rpc function or a job.
 *
 * **Wait for one text before you start the next in the same call:** the memory of two adds up.
 */
export async function plainText(html: string): Promise<string> {
    const steps = plainSteps(html)
    return html.length <= MAX_HTML_LENGTH_IN_HOOK ? atOnce(steps) : inTurns(steps)
}
