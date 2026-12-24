---
title: Setting up a new server
summary: Open the setup link of a new server and create its owner
tags: [setup, "first run", owner, token, install]
order: 1
---

A new server has no user. The first person to set it up becomes the owner.

## To create the owner

1. Start the server. It writes one line with a setup link to its log.
2. Open the link, then select **Continue in the browser**. If you have the mobile app on this device, you can select **Open in the app**.
3. Type your name, your email and a password with 12 characters or more, then type the password again. The server refuses a password that many people use. You sign in with this email later.
4. Select **Create the owner**.

You are then signed in as the owner.

Keep the link secret until you have an owner: each person who has it can become the owner.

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

- Set the name and the logo: see [Organization branding](help://core:organization-branding).
- Invite the other people: see [Members and roles](help://core:organizations).
- Hide the apps that you do not need: see [Hiding apps](help://core:hiding-apps).
