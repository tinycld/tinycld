---
title: Storage
summary: Set a storage limit for each user, and see who uses the storage
tags: [storage, quota, limit, space, files, full]
order: 27
---

Only an owner or an admin can open the storage settings.

## Set a limit for each user

1. Open **Settings → Storage**.
2. Type the limit in GB in **Limit (GB)**. You can use two decimals, for example `1.5`.
   When your region has a decimal comma, you can type it. When you leave the field, it shows a point.
   When the text is not a number, the field keeps it and shows an error.
3. Choose **Save Limit**, or press ⌘S.

The limit is the same for each user. It counts the files and other stored data
that the apps measure. It does not count shared data that has no owner.

To remove the limit, make the field empty, or enter `0`, and save.

## See who uses the storage

**Used by each user** shows the users with the largest use first. A user over
the limit has the text **Over the limit**. This can occur when you set a lower
limit. The user loses no data, but cannot add more.

To see more users, scroll to the end of the list. The list follows a change in a
few seconds. When a file gets another owner, open the page again to see the new
numbers. An organization with more than 20,000 users cannot see this list.

**Used by the organization** is the total. It can be larger than the sum of the
users, because it includes shared data and the data of deleted users.

## When the space is full

The app refuses a new file that does not fit. A message shows how much storage
is used, the limit, and how much is available.

To make space, the user deletes files. An owner or an admin can also set a
higher limit.

The operator of the server can set a limit for the organization. When the
message starts with **Organization**, the new data does not fit in that limit. A
higher limit for each user does not help then. Delete data, or ask the operator
for more space.
