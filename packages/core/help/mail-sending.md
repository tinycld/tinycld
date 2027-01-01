---
title: Mail sending
summary: Set the mail server that invitations and other messages go out through
tags: [mail, email, smtp, send, invitations, operator]
order: 52
---

The server can send invitations, links and other messages by mail. Only an owner can set this up.

While sending is off, no mail goes out. Invitations and links show in the app, and you give them to the person.

The **Email** step of the setup names the apps that send mail. It says which apps use these settings, and which apps have their own.

## To turn sending on

1. Open **Settings → Mail sending**.
2. In **Sender**, write the address that the mail comes from. You can add a name, such as `Crew <crew@example.org>`.
3. In **Mail server** and **Port**, write the values of your SMTP server.
4. Choose the **Encryption** that the server asks for. **None** is only for a mail server on the same machine as this server.
5. If the mail server asks you to sign in, write the **User name** and, in **New password**, the password.
6. Turn on **Send mail**.
7. Select **Save**. The app can ask for your password.
8. Restart the server.

The server uses a new password at once. It uses the other new values only after a restart. So when you change the mail server and its password together, restart the server at once: until then, the new password goes to the old mail server, and mail fails.

When the server cannot use a stored value at a start, the page says so. Each start tries the stored values again. Correct what is wrong, and then restart the server. When nothing is wrong now, for example after an outage, a restart is enough.

The app sends no test message. To see that mail works, invite a person after the restart.

## The password

The app never shows the password. It shows only **Set** or **Not set**. To keep it, leave **New password** empty. To delete it, select **Remove**.

## When a save does not finish

The app saves the values one after the other. When one fails, the page says which values are stored and which are not. Correct the cause, then select **Save** again.

## To turn sending off

Turn off **Send mail**, select **Save**, then restart the server.

## When the settings cannot be changed

The configuration of the server can set these values. Then the page shows them, and you change them there.
