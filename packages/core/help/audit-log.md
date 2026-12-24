---
title: Audit log
summary: See who changed what, and who signed in
tags: [audit, log, history, changes, security, sign-in]
order: 31
---

Only an owner or an admin can open the audit log. Nobody can change it.

## To see who changed something

1. Open **Settings**, then **Audit log**.
2. Look in **Changes**. The newest change is at the top.
3. Select a change to see its details: the old and the new values, or the values that a deleted record had.

Each row has the person, the action, the type of the record, its name and the time. The time is in the time zone of your device.

- **System** made a change that no person started.
- **Unknown person** is a person that the server did not find.
- A deleted person keeps the name that they had at the time of the change.
- **Hidden** is a value that the log does not show, for example a password or the name of a personal label. **Empty** is a field with no value.

A change that another program makes with an API token of a person has the name of that person. The same applies to a change by an administrator who works as that person.

## To find a change

- **Search:** type 3 characters or more. The search looks in the name of the record, the type and the action. It ignores shorter words.
- **All actions** and **All types** show only one action or one type. The lists have what is in the log.
- **All dates** shows only the changes until the end of a day.

To see older changes, select **Load 50 more** at the end of the list. The list shows 950 changes at most, and 200 for a search. Then select **Show older changes**, or select an earlier day.

## New changes

A new change does not move the rows that you read. When there are new changes, the button **Show new changes** comes at the bottom. Select it to put them at the top.

## To see who signed in

Select **Sign-in events**. The list has the sign-ins, the failed sign-ins, and the changes of accounts, such as a new password or another role.

- An owner or an admin sees their own events, and those of the persons whose account they may change. The events of other owners and admins do not show.
- A person who manages the server sees the events of each account.
- **Network** is a part of the address of the computer. It helps you to find a sign-in from an unknown place. It does not name a person or an exact place, and it does not show for each event.

This list does not change by itself. Select **Refresh** to see new events.
