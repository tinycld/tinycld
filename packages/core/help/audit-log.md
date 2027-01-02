---
title: Audit log
summary: See who changed what, and who signed in
tags: [audit, log, history, changes, security, sign-in]
order: 31
---

Only an owner or an admin can open the audit log. Nobody can change an entry of it.

## To see who changed something

1. Open **Settings**, then **Audit log**.
2. Look in **Changes**. The newest change is at the top.
3. Select a change to see its details: the old and the new values, or the values that a deleted record had.

Each row has the person, the action, the type of the record, its name and the time. The time is in the time zone of your device.

- **System** made a change that no person started. When a person becomes a guest, the app removes them from their groups. These changes also show **System**, so their entries do not name who changed the role.
- **Unknown person** is a person that the server did not find.
- A deleted person still shows by name. A person who never had a name shows as **Deleted person**, also in the details of a change.
- **Hidden** is a value that the log does not show, for example a password. **Empty** is a field with no value.
- The log shows only the start of a long text. When only the end changed, the old and the new value look the same.
- A personal label or a personal rule shows with no name, because only its owner can see it.

Some changes have the name of a person who did not make them in their own session. The row then has one of these texts:

- **with an API token:** a program made the change with a token of the person.
- **by an administrator who worked as this person:** a person who manages the server made the change.
- **in a session that an app started:** an app made the change in a session that it started for the person.
- **by an automation rule:** an [automation rule](help://core:rules) made the change. It ran with the access of the person. The details show the id of the rule.

Changes from before this version do not have these texts.

## How long the log keeps a change

To set the time, an owner opens **Settings**, then **Audit log**, and selects **Change** above the list. The choices are:

- **90 days.** The log has this time until an owner chooses another one.
- **1 year**
- **3 years**
- **Never delete.** The log keeps all changes.

The line above the list tells each owner and admin the time that applies. Only an owner can change it.

The app deletes older changes once each day. **You cannot get a deleted change back**, so the app asks you before it takes a shorter time. A longer time does not bring back changes that are gone.

This time is for the list **Changes** only, not for **Sign-in events**.

## To find a change

- **Search:** type 3 characters or more. The search looks in the name of the record, the type and the action. It ignores shorter words.
- **All actions** and **All types** show only one action or one type. The lists have what is in the log.
- **All dates** shows only the changes until the end of a day.

To see older changes, select **Load 50 more** at the end of the list. A search shows about 200 changes at most. Then select **Show older changes**. The list shows about 90,000 changes at most: for older ones, select an earlier day.

When too many changes have the word of your search, use a longer word or select an earlier day.

## New changes

A new change does not move the rows that you read. When there are new changes, the button **Show new changes** comes at the bottom. Select it to put them at the top.

## To see who signed in

Select **Sign-in events**. The list has the sign-ins, the failed sign-ins, and the changes of accounts, such as a new password or another role.

- An owner or an admin sees their own events, and the events of each person who does not manage the server, also of other owners and admins. A member or a guest does not see the events of other persons.
- A person who manages the server sees the events of each account.
- **Network** is a part of the address of the computer. It helps you to find a sign-in from an unknown place. It does not name a person or an exact place, and it does not show for each event.

This list does not change by itself. Select **Refresh** to see new events.
