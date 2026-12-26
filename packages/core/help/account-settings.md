---
title: Your password and your devices
summary: Change your password, see where you are signed in, sign out a device that you lost, and delete your account
tags: [account, password, security, devices, sessions, sign out, lost, delete]
order: 25
---

For your name and your email, see [Your name and email](help://core:profile).

## To change your password

1. Open **Settings → Security** and select **Change password**.
2. Type the new password two times. It has 12 or more characters, and it is not a common password.
3. Select **Change password**, or press ⌘Enter.
4. If the app asks for it, type your present password. With [two-step verification](help://core:security-mfa), also type a code.

You stay signed in on this device. Each other device is signed out at once. Your [app passwords](help://core:security-app-passwords) continue to work.

Your other phones can still show your notifications. To stop that, open **Settings → Notifications**, and select **Remove** beside each phone in **Your phones**.

If you forgot your password, see [Signing in](help://core:signing-in).

## To see where you are signed in

**Settings → Security → Signed-in devices** has a row for each browser and each app in which you are signed in, with the time of the last use. **This device** is the one in front of you.

A row with **An administrator, as you** is a person who manages the server and works as you, for example to help you.

## If you lose a device

1. In **Settings → Security → Signed-in devices**, select **Sign out everywhere**, and select it again in the dialog. Each device is signed out, also the one in front of you, and gets no push messages until somebody signs in there again.
2. Wait until the sign-in page says "You are signed out on each device.", then sign in again. This can take a minute. If the page says that the other devices can still be signed in, sign in and do step 1 again. If no text comes, sign in and look at **Signed-in devices**.
3. Change your password if another person can know it.
4. Revoke the app passwords that the device used. **Sign out everywhere** does not stop them.

To sign out only one device that you know, for example a computer that you borrowed, select **Sign out** beside it. For a phone, also [stop its notifications](help://core:notifications).

## To delete your account

**Settings → Account access** deletes your account. This is final: nobody can bring
the account back.

Your name, your picture and your work stay in the organization. Your published reports
go to an owner or an admin. Nobody gets the rest of your work as its new owner. A shared
report draft stays, and only the people with a share can open it. When its last share
goes, the draft is deleted. **A report draft that is not shared is deleted.** The dialog shows the number of these drafts before you
delete the account, or says that it cannot count them. To take your picture away,
[remove it](help://core:personalizing-your-avatar) before you delete the account.

To give your work to another person, do not delete the account. Ask somebody to
[remove your account](help://core:organizations) and to give your work to that person:

- A member or a guest asks an owner or an admin.
- An admin asks an owner.
- An owner asks the person who manages the server.

Your [rules](help://core:rules) stop. The rules of the organization that run as you
go off. An owner or an admin can turn on a rule of the organization again.

1. Select **Delete my account**.
2. Type your email. An account with no email uses the name.
3. Select **Delete my account** again. If the app asks for it, type your password.

You are then signed out on each device, and your app passwords stop.

These accounts cannot be deleted:

- The last owner of the organization. Make another person an owner first.
- The last account that manages the server. The person who runs the server must first
  give this right to another account.
- An account that an app still needs, for example because only you have something that
  the others need. The dialog then says what to do first.
