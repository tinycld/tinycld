---
title: Backups
summary: See the backup sets, set their hours and place, and restore one with a command
tags: [backup, restore, s3, operator]
order: 54
---

A backup set holds the database and, for most sets, the files. An owner or an admin sees the sets in **Settings → Backups**: the time, the size and the kind of each one. The size does not count the files.

- **Scheduled**: made at the hours that you set.
- **By hand**: made with a command.
- **Before a change of the database**: made by the server before it changes its database. The server keeps the last 10.

The line above the sets tells when the last backup was made. It has a warning color when there is no backup, or when the last one is more than 7 days old. A set from before a change of the database does not count as a backup.

A set that does not pass its check is not in the list.

## To set the hours

Only an owner can do this.

1. Open **Settings → Backups**.
2. In **Hours (UTC)**, choose **Each day** or **Each week**. Then set the time, and for a week the day. The server reads them in UTC.
3. In **Sets to keep**, you can write how many sets stay. With no value, 7 sets stay.
4. Select **Save**, then restart the server.

**Never** stops the scheduled sets. A time that passes while the server is stopped has no set.

## To keep the sets on S3

With no other choice, the sets are on the disk of the server, with no encryption. A set on S3 is encrypted with the **backup key**.

1. On the server, make a key with `ferrobase backup new-key`. Put the line that it prints in the environment of the server. The app cannot set this key.
2. Keep a copy of the key apart from the backups. **Without the key, no one can open an S3 set.**
3. In **Settings → Backups**, choose **S3 storage** and write the address, the bucket, the access key ID and the secret access key.
4. Select **Save**, then restart the server.

The server uses a new secret access key at once, and the other new values only after a restart. So when you change the S3 place and its secret together, restart the server at once: until then, the new secret goes to the old place.

When the server cannot use a stored value at a start, for example after a wrong key, the page says so. When it says that the server makes no scheduled backup, a new secret access key also needs a restart. Each start tries the stored values again. Correct what is wrong, and then restart the server. When nothing is wrong now, for example after an outage, a restart is enough.

Each server needs its own bucket or folder. After a restore, choose a new folder.

## Commands on the server

The app cannot start, look into or restore a backup. Run these on the server, with your own data directory.

To make a set now:

```
ferrobase backup now --data /var/lib/ferrobase
```

To list the sets:

```
ferrobase backup list --data /var/lib/ferrobase
ferrobase backup list --data /var/lib/ferrobase --from pre-migration
```

To restore a set, **stop the server first**. A restore replaces the database:

```
ferrobase backup restore <set> --data /var/lib/ferrobase --replace
```

For a set that was made before a change of the database, add `--from pre-migration`.

For S3, `list` and `restore` read the backup key and the secret access key from the environment: `FERROBASE_BACKUP_KEY` and `FERROBASE_BACKUP_S3_SECRET_ACCESS_KEY`.
