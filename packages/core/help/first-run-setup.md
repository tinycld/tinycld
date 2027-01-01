---
title: Setting up a new server
summary: Open the setup link of a new server, create its owner and do the setup steps
tags: [setup, "first run", owner, token, install]
order: 1
---

A new server has no user. The first person to set it up becomes the owner.

Keep the clock of the server correct with a time service (NTP), because the app deletes old entries by the clock.

## To create the owner

1. Start the server. It writes one line with a setup link to its log.
2. Open the link, then select **Continue in the browser**. If you have the mobile app on this device, you can select **Open in the app**.
3. Type your name, your email and a password with 12 characters or more, then type the password again. The server refuses a password that many people use. You sign in with this email later.
4. Select **Create the owner**.

You are then signed in as the owner, and the setup steps open.

Keep the link secret until you have an owner: each person who has it can become the owner.

## To do the setup steps

Each step saves its own choices. You can change all of them later in the settings.

1. **Organization**: type the name of your organization. You can also upload a logo and select a brand color. The logo saves at once, and the name and the color save when you press **Continue**.
2. **Apps**: clear each app that you do not need. An app with terms opens when you press it and agree to its terms. The step also asks **Update apps automatically**: see [Automatic updates](help://core:automatic-updates). It is off until you turn it on. Only an owner sees this step. With no app, it shows only the question, and it does not show when the configuration of the server sets the answer.
3. **Email**: to send invitations by mail, type the sender and the mail server, turn on **Send mail** and press **Continue**. Mail starts after the server restarts. Until then, the **Team** step shows a link for each invite. To go on with no mail, press **Continue** with no change. Only an owner sees this step, and it does not show when the app cannot set the sending. See [Mail sending](help://core:mail-sending).
4. **Team**: type the email of a person, choose **Member** or **Admin**, and press **Invite**. The page then shows a link. Copy it and send it to the person, who opens it and sets a password. The app shows a link only one time, so copy it before you go on. If you did not copy it, open the person in **Settings → Members** and make a new link. **Continue** works when the organization has a second person. If you work alone, or if no seat is free, skip this step. You can invite people later in **Settings → Members**, and there you can also invite a guest.

An app can add a step of its own.

To go on without a step, press **Skip this step**. To open a step again, press its name in the list at the top.

The last page shows how many apps and people there are. Press the button with the name of your organization to open the app. The setup is then complete, and it does not open again.

If you close the app before the last page, the setup opens again at the next start, at the first step that is still open. A link to a page of the app opens that page, and not the setup.

The setup opens only for an owner. An admin whom you invite before the end gets the app as usual.

## If the page has no link for the browser

The page shows **Continue in the browser** only when the operator of the server set the address for it. Without it:

1. Open the address of the server in your browser. The page **Set up your server** opens.
2. Copy the part of the setup link after `#token=`, and paste it in **Setup token**.
3. Fill in the other fields and select **Create the owner**.

## If the setup token is not correct

The server makes a new token each time it starts, until it has an owner. Use the newest line of the log. If you do not find the line, start the server again.

After five wrong tokens, wait 10 minutes and try again.

If the page says that the server has an owner already, another person was faster. Sign in with your own account, or ask that person for an invite.

## What to do next

- Invite the other people: see [Members and roles](help://core:organizations).
- Change the name, the logo or the color: see [Organization branding](help://core:organization-branding).
- Change which apps show: see [Hiding apps](help://core:hiding-apps).
