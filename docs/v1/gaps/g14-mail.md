# G14: attachments, Cc, Bcc, names and two headers in `mail.send`

Base: Ferrobase `6fcd7676a2c59111db35cf2d5523ef259974b19a`. Method: reading only. No test, build or run.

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

Each new option is optional.

- **Recipients.** One call is one mail. Each recipient sees the addresses of To and Cc. No recipient sees an address of Bcc, and the mail has no `Bcc` header.
- **`fromName`** replaces only the name in `From`. The address stays the one of `mail.from`, so server code cannot send as another address.
- **Names** can have letters that are not ASCII. The server quotes or encodes each name (RFC 5322, RFC 2047). So a name with a comma, a quote or `<` cannot add an address.
- **Attachments.** The name can have letters that are not ASCII. An attachment is never inline.
- **`autoSubmitted`** writes the header `Auto-Submitted` (RFC 3834). An answering machine does not answer a mail with `auto-generated`. A rule that forwards a mail sends `auto-forwarded`, as the old server does.
- **`header`** is one header of the application. Our mail has `X-TinyCld-Loop` with the host of the server, so that a deployment knows its own mail when it comes back.
- **No injected header.** A line break or a control character in a name, a file name, a type or a header value is `invalid_request`.
- **`template`** works with each new option.

## The answer of Ferrobase

Ferrobase takes the behavior above. It is in work there and comes in the pin after the next one.

```ts
type Address = string | { address: string; name?: string }

interface MailAttachment {
    name: string
    type: string
    bytes: Uint8Array | ArrayBuffer
}

interface NewMailOptions {
    // The content options of today stay
    to: Address | Address[]
    cc?: Address | Address[]
    bcc?: Address | Address[]
    fromName?: string
    replyTo?: Address
    attachments?: MailAttachment[]
    autoSubmitted?: 'no' | 'auto-generated' | 'auto-replied' | 'auto-forwarded'
    header?: { name: string; value: string }
}
```

**Headers**

- `autoSubmitted` is `auto-generated` when a call gives none. `no` writes `Auto-Submitted: no`.
- The name of `header` is `X-` and then letters, digits or `-`. It is at most 64 bytes, and it does not start with `X-Ferrobase-`. The value is at most 256 bytes. Another name or value is `invalid_request`.
- Each mail also has `X-Ferrobase-Origin: package/<name>`.

**Limits**

| Limit | Value | Error above it |
|---|---|---|
| Recipients of one call (To, Cc and Bcc) | `mail.maxRecipients`, 50 | `too_many_recipients` |
| Bytes of all attachments before the encoding, and the memory of the call | `mail.maxAttachmentBytes`, 10 MiB | `attachment_too_large` |
| Another limit | | `limit_exceeded` |

Our limit of 10 recipients of a report stays our own rule.

**Other facts**

- One call counts as 1 in `mail.sendsPerMinute`.
- Native code makes the base64 text of an attachment, so it is not in the JavaScript heap.
- An attachment by the id of a stored file is not a part of this change.
- The answer has `refused: string[]`. The call fails with `mail_refused` only when the server refuses all recipients.
- The line in `captured-mail.jsonl` has To, Cc, Bcc, the sender name, the reply address, `autoSubmitted`, the header, and `{ name, type, bytes, sha256 }` of each attachment. A test can then assert them.

**Our choice for a report.** A report that a person sends by hand has `autoSubmitted: 'no'` and `replyTo` = that person, so an "I am away" reply reaches them. A scheduled report keeps the default.

## Interim

- Reports, planned in Task 15 of lane 1c: `email-status` answers `{ canSend: false }`, and the client hides "Email".
- Automation: a limit of mails for each rule in an hour (`packages/core/server/internal/automation/limits.ts`). `automaticHeaders` (`packages/core/server/internal/automation/automatic-headers.ts`) has the two headers, and nothing calls it yet.

## Users

Lane 1c (a report by email), lane 1d (the mail of a rule), and the `books` lane (documents by email).

## Size

Medium: the options and their checks, a multipart message, and the capture line.
