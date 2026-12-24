# G14: attachments, Cc, Bcc, names and two headers in `mail.send`

Base: Ferrobase `6fcd7676a2c59111db35cf2d5523ef259974b19a`. Method: reading only. No test, build or run. "Not verified" marks each open point.

**The test cases**

1. A person sends a report as a file by email. The mail has at most 10 addresses in To and Cc together, with at least one in To. It has a text and one file of at most 10 MB (CSV, Excel or PDF). The sender is `Ann Example via <app name>` with the address of the server, and an answer goes to the person.
2. A rule of a user sends a mail when a record changes. Another server can answer it automatically, and that answer can start the rule again.

## Present state

- `mail.send` takes `to`, `replyTo`, and either `template` with `data`, or `subject`, `text` and `html` (`client/src/server.d.ts`, `export const mail`).
- `to` and `replyTo` are one bare address: no name and no list (`README.md`, "Mail in server code").
- Any other option (`cc`, `bcc`, `from`) is `invalid_request`. Server code sets no other header.
- The sender is always `mail.from` of the server.
- The answer is `{ transport, code }`.
- `mail.sendsPerMinute` counts calls (default 60).
- `text` and `html` are at most 1 MiB each. There is no attachment.

## Wanted behavior

Each new option is optional. A call of today gives the same mail as today.

```ts
type MailAddress = string | { address: string; name?: string }

interface MailAttachment {
    name: string
    type: string
    bytes: Uint8Array
}

interface NewMailOptions {
    // The content options of today stay
    to: MailAddress | MailAddress[]
    cc?: MailAddress[]
    bcc?: MailAddress[]
    fromName?: string
    replyTo?: MailAddress
    attachments?: MailAttachment[]
    autoSubmitted?: 'auto-generated' | 'auto-replied' | 'auto-forwarded'
    header?: { name: string; value: string }
}
```

- **Recipients.** One call is one mail. Each recipient sees the addresses of To and Cc. No recipient sees an address of Bcc, and the mail has no `Bcc` header.
- **`fromName`** replaces only the name in `From`. The address stays the one of `mail.from`, so server code cannot send as another address.
- **Names** can have letters that are not ASCII. The server quotes or encodes each name (RFC 5322, RFC 2047). So a name with a comma, a quote or `<` cannot add an address.
- **Attachments.** The name can have letters that are not ASCII. An attachment is never inline.
- **The size limit** is a value that the caller can read before it makes the file, for example `mail.maxAttachmentBytes`. It is the sum of the bytes before the encoding. We need at least 10 MB (10,485,760 bytes). A larger mail is refused with a code of its own, not with `mail_failed`.
- **`autoSubmitted`** writes the header `Auto-Submitted` (RFC 3834). An answering machine does not answer such a mail. A rule that forwards a mail sends `auto-forwarded`, as the old server does.
- **`header`** is one header of the application. Our mail has `X-TinyCld-Loop` with the host of the server, so that a deployment knows its own mail when it comes back.
- **No injected header.** A line break or a control character in a name, a file name, a type or a header value is `invalid_request`. The name of `header` starts with `X-`.
- **`template`** works with each new option.
- **Capture.** The line in `captured-mail.jsonl` has To, Cc, Bcc, the sender name, the reply address, the two headers, and the name, type and size of each attachment. A test can then assert them.
- **A refused recipient.** SMTP can refuse one address and accept the others. The answer lists the refused addresses, for example `refused: string[]`. The call fails with `mail_refused` only when the server refuses all of them.

## Open questions

1. The largest number of recipients in one call. We need 10.
2. Does a call with 10 recipients count as 1 or as 10 in `mail.sendsPerMinute`? Proposal: 1, as today.
3. The memory of a call with a file of 10 MB: the bytes, and the base64 text of about 14 MB. Proposal: native code makes the base64 text, so it is not in the JavaScript heap. Not verified: the heap limit of a call with these bytes.
4. Is an attachment by the id of a stored file also useful, with no bytes in JavaScript? We do not need it for the test cases.

## Interim

- Reports, planned in Task 15 of lane 1c: `email-status` answers `{ canSend: false }`, and the client hides "Email".
- Automation: a limit of mails for each rule in an hour (`packages/core/server/internal/automation/limits.ts`). `automaticHeaders` (`packages/core/server/internal/automation/automatic-headers.ts`) has the two headers, and nothing calls it yet.

## Users

Lane 1c (a report by email), lane 1d (the mail of a rule), and the `books` lane (documents by email).

## Size

Medium: the options and their checks, a multipart message, and the capture line.
