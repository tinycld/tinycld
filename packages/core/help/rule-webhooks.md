---
title: Check a webhook of a rule
summary: How your own server knows that a webhook is from a rule of TinyCld, with an example.
tags: [automation, rules, webhook, secret, signature, developer]
order: 70
---

A rule can post to a web address on another server. This page is for the person who writes the code of that server.

## To sign the posts

Give the action of the rule a **secret**. Use a long random text, and put the same text on your server. TinyCld does not send the secret and does not show it again. Without a secret, the posts have no signature, and anybody can send a false one.

## An example

With the secret `a-secret-of-the-rule`, a post has for example these headers and this body:

```
X-TinyCld-Delivery: 0b7f4a52-6c1d-4e9b-9d3a-5f2e8c7a1b60-0
X-TinyCld-Timestamp: 1767225600
X-TinyCld-Signature-256: sha256=b9e04be24c4c3f38ddeeddf1b35adde27e12fe06847f55cd21a5f6f757bfe44c

{"collection":"widgets/orders","record":{"title":"A new order"},"rule":{"id":"rule-1","name":"Tell the shop"}}
```

The signature is of a text with four lines, and then the body as it came:

```
v1
0b7f4a52-6c1d-4e9b-9d3a-5f2e8c7a1b60-0
1767225600

{"collection":"widgets/orders","record":{"title":"A new order"},"rule":{"id":"rule-1","name":"Tell the shop"}}
```

The lines are `v1`, the id of the post, its time in seconds since 1970, and the event. A post of a rule has no event, so the fourth line is empty.

## To check a post

Make the HMAC-SHA-256 of the text with your secret, and compare it with the header. This is the check in JavaScript for Node:

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

export function isFromTinyCld(headers, body, secret, now = Date.now()) {
    const id = headers['x-tinycld-delivery'] ?? ''
    const time = headers['x-tinycld-timestamp'] ?? ''
    const event = headers['x-tinycld-event'] ?? ''
    if (!(Math.abs(now / 1000 - Number(time)) <= 300)) return false
    const hmac = createHmac('sha256', secret)
    hmac.update(`v1\n${id}\n${time}\n${event}\n`).update(body)
    const expected = Buffer.from(`sha256=${hmac.digest('hex')}`)
    const given = Buffer.from(headers['x-tinycld-signature-256'] ?? '')
    return given.length === expected.length && timingSafeEqual(given, expected)
}
```

- Give it the bytes of the body as they came. If you read the JSON and write it again, the signature can be different.
- The check refuses a post that is more than 5 minutes old, so nobody can send an old one again later.
- Keep the id of each post for a time, and ignore a post with an id that you have.
