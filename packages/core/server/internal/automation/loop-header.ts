/**
 * The mark of each email of a rule. A package of this app that receives mail knows by it that a rule of this server sent
 * the mail, so that the rule does not start again on its own mail. `url` is `publicUrl()`.
 */
export const loopHeader = (url: string | null) => ({
    name: 'X-TinyCld-Loop',
    // A server that takes requests has a public URL. Only a check of the code and a command with no server have none
    value: url === null ? 'unknown' : new URL(url).host,
})
