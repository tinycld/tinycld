---
title: Two-step verification
summary: Protect your account with a code from an authenticator app, and keep recovery codes for when you lose your phone
tags: [security, mfa, 2fa, two-factor, totp, authenticator, recovery codes]
order: 26
---

With two-step verification, a sign-in needs your password **and** a 6-digit code from an authenticator app on your phone.

## To turn it on

1. Open **Settings → Security**.
2. In **Authenticator app**, select **Set up an authenticator app**. The app can ask for your password first.
3. Scan the QR code with an authenticator app, such as Google Authenticator, 1Password or Authy. If you cannot scan it, type the key below the code into the app.
4. Type the 6-digit code that the app shows, then select **Turn on**.
5. Save the 10 recovery codes, then select **I saved my codes**. You will not see them again.

If you leave the page before the last step, the key and the codes go away. Start again, or make new recovery codes.

Your other devices stay signed in. To end them, see [Your password and your devices](help://core:account-settings).

## To sign in

See [Signing in](help://core:signing-in). Each code works one time. If a code is refused, wait for the next one.

## If you lose your phone

On the code page, select **Use a recovery code** and type one of your codes. Each recovery code works one time. **Settings → Security** shows how many are left.

Then select **Turn off** in **Settings → Security**, and set up the app on your new phone. **Turn off** can ask for one more recovery code.

Ask an owner or an admin to reset your two-step verification in these cases:

- **Your organization requires two-step verification.** You cannot turn it off yourself, and **Settings → Security** says so. After the reset, your next sign-in asks you to set up the new phone.
- **You have no recovery code left.**

See [Help a member sign in](help://core:member-sign-in-help). An owner or an admin can help only a person with a lower role. If nobody has a higher role than you, ask the person who manages the server.

## To make new recovery codes

In **Settings → Security**, select **New recovery codes**. Your old codes stop at once.

If the connection stops before the new codes show, your old codes may not work any more. Make new codes again.

## To turn it off

In **Settings → Security**, select **Turn off**. Your recovery codes stop too. If your organization requires two-step verification, you cannot turn it off.

## Mail, calendar and contacts apps

These apps cannot ask for a code. When two-step verification is on, your account password does not work in them. Give each one its own [app password](help://core:security-app-passwords).

## To require it for each person

The person who manages the server can do this in **Settings → Sign-in security**, with **Require two-step verification**. Other people do not see this page.

- A person with no authenticator app sets one up at the next sign-in. People who are signed in now stay signed in.
- Account passwords stop at once in mail, calendar and contacts apps, for each person. App passwords continue to work.
- Nobody can turn off their own two-step verification while it is required.
