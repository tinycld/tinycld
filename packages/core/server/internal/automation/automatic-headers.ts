/**
 * The headers that stop a loop of mails: an answering machine does not answer a mail with `Auto-Submitted` (RFC 3834).
 * `host` is the host of this server.
 *
 * Nothing calls it: `mail.send` takes no headers before G14. Until then only the limit of a rule in
 * `limits.ts` stops a loop.
 */
export const automaticHeaders = (host: string) => ({
    'Auto-Submitted': 'auto-generated',
    'X-TinyCld-Loop': host,
})
