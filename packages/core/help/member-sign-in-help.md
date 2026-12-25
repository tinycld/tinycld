---
title: Help a member sign in
summary: For an owner or an admin. Give a member a link for a new password, reset two-step verification, or sign the member out everywhere
tags: [admin, members, password, reset, mfa, two-step verification, locked out, disable]
order: 29
---

When a member cannot sign in, an owner or an admin can help:

1. Open **Settings → Members** and choose the person.
2. Go to **Sign-in help**. It also shows if two-step verification is on.

You can help only a person whose role is below your own. Your own account has no
sign-in help here.

Before you change anything, make sure who asks. A person with a stolen password
would ask for the same things. The app can also ask for your own password first.

## The member forgot the password

- Choose **Make a reset link**. The app shows a link. Copy it and send it to the
  person.
- Or choose **Email a reset link**. Change the address if the person cannot read
  the mail of the account. The server sends the link, if it is set up to send
  email. The app also shows it.

The person opens the link and chooses a new password. The link works for 30
minutes, and a new link stops the older one. Send it only to the person: whoever
opens it gets the account.

When the new password is set, each session of the person ends. The app passwords
stop too, so the person makes new ones for the mail and calendar apps.

## The member lost the phone and the recovery codes

Choose **Reset two-step verification**, then **Reset**. This removes the
authenticator app and the recovery codes, and it ends each session. The person
signs in with the password and turns on two-step verification again.

The app passwords still work after this. If a stranger can have one, send a reset
link also: a new password stops them.

## The member lost the password and the phone

1. Choose **Reset two-step verification** first. It stops each reset link that you
   sent before.
2. Then make a reset link and send it.

These changes also stop a reset link that was sent: **Sign out everywhere**, a new
role, and **Disable the account**. Make a new link after them.

## The member lost a device

Choose **Sign out everywhere**. Each session ends at once. The password stays the
same, and the app passwords still work.

## Stop the access of a member

Choose **Disable the account**, then **Disable**. The person is signed out at once
and cannot sign in. The app passwords stop. The data stays. The share links of this
person do not work while the account is disabled.

To give the access back, choose **Enable the account**. The person signs in with
the same password, and makes new app passwords. The share links of the person work
again, but the links of a guest do not.

For a person who did not accept the invite yet, a disable stops the invite link.
After the enable, make a new link and send it.

For the roles and the invites, see [Members and roles](help://core:organizations).
