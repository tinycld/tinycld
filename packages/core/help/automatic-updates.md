---
title: Automatic updates
summary: Let the server update the apps that came from npm, at a time of the day that you choose
tags: [updates, upgrade, automatic, apps, packages, npm, operator]
order: 51
---

The server can update apps by itself. Only an owner can turn this on. It is off until then.

## What it updates

It updates only the apps that somebody installed on the server from npm. It does not update:

- the server itself,
- the apps that come with the server,
- apps that were installed from a directory.

The server itself and the apps that come with it change only with a new version of the server. To update an app from a directory, see [Installing packages](help://core:installing-packages).

## To turn it on

1. Open **Settings → Automatic updates**.
2. Turn on **Update apps automatically**.
3. In **Start from** and **Start until**, set the time of the day in which an update can start. It must be 60 minutes or more. It can pass midnight, such as 23:00 to 01:00.
4. In **Time zone**, check the name of your time zone, such as `Europe/Berlin`.
5. Select **Save**. The app can ask for your password.

An update can make the app load again for each person who uses it. Choose a time when nobody works.

The setup of a new server also asks this question. It has no times: you set them here.

## To turn it off

Turn off **Update apps automatically**, then select **Save**.

## What an update does not do

- It does not take a new major version of an app, or a step that can change how an app works, such as a pre-release. Somebody must update it by hand.
- It does not delete data, and it gives an app no new permission.
- A set of versions that failed is not tried again.

## The last update

**Last update** shows when the server last tried, and which apps changed. When the text says that somebody must look at the server, ask the person who manages it.

## When you get a notification

The owners and admins get a notification when an update fails, when the server stops while it changes the apps, or when an update ends with an error. The notification of an owner opens **Automatic updates**.

They get none for a good update, or when the server stops before it starts to change the apps. They also get none when nothing changed and the next time tries again by itself: the package registry did not answer, the server was busy, an app changed during the update, or the server did not have enough memory.

## When the settings cannot be changed

The configuration of the server can set these values. Then the page shows them, and you change them there.

Some ways to run a server make no automatic updates, also when the switch is on. If **Last update** stays empty after the time that you set, ask the person who manages the server.
