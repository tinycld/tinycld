---
title: App passwords
summary: Give mail, calendar, contacts and file apps their own password, so that they work with two-step verification
tags: [security, app password, imap, smtp, caldav, carddav, webdav, mfa]
order: 28
---

An app password is a password for one app, such as Apple Mail, Thunderbird, DAVx⁵ or a file manager. These apps cannot ask for the code of two-step verification.

When [two-step verification](help://core:security-mfa) is on, or your organization requires it, your account password does not work in these apps. Use an app password.

## To create an app password

1. Open **Settings → Security**.
2. In **App passwords**, select **Create an app password**.
3. Type the name of the app or the device, such as "Thunderbird on my laptop", and select **Create**. The app can ask for your password first.
4. Copy the app password, and paste it into the app where it asks for your password.

In the app, the user name is the email of your account, and the server is `{{server-host}}`.

You see an app password only one time. If you lose it, revoke it and create a new one.

An app password works for mail, and for calendars, contacts and files. It does not work on the sign-in page. You can have 50 app passwords.

## To revoke an app password

In **Settings → Security**, select the bin beside the app password, then **Revoke**. The app cannot sign in from then on. Do this when you do not use the app now, or when you lose the device.

## When app passwords stop by themselves

- You set a new password with a link, because you forgot the old one.
- An owner or an admin disables your account.
- The person who manages the server sets a new password for you, or changes the keys of the server.

They continue to work when you change your password in **Settings → Security**. If another person can know one, revoke it.
