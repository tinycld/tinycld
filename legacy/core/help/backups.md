---
title: Backups & restore
summary: Back up the whole organization to your own storage, and restore it
tags: [backup, restore, export, disaster recovery, s3, pbs, proxmox]
order: 56
---

## What a backup contains

A backup is one encrypted file. It holds the database, every uploaded file,
and the list of installed packages with their versions. It does not hold
build output — a restore rebuilds the packages from that list.

## Back up from Settings

1. Open **Settings → Backups**.
2. Enter an **upload URL**. The server streams the backup to this URL with an
   HTTP PUT, so use a presigned PUT URL from your storage provider (S3, R2,
   B2, GCS and MinIO all support these). Presign it **without** a
   content-length condition; the upload is chunked. The URL must point to a
   host the server can reach across the network — an address on the server
   itself is refused.
3. Enter a **passphrase** of at least 12 characters, twice. The backup is
   encrypted with it. If you lose the passphrase, the backup cannot be read
   by anyone, including us.
4. Choose **Start backup**. The row in **History** shows progress and the
   result. Owners and admins receive a notification when it finishes.

To make a presigned PUT URL with the AWS CLI:

```
aws s3 presign --expires-in 3600 s3://my-bucket/tinycld/backup.age --method PUT
```

## Back up to Proxmox Backup Server

A repository backs the organization up on a schedule. Each run is a full
snapshot, but Proxmox Backup Server (PBS) stores only the parts that changed,
so a daily backup is small.

1. On PBS, make an API token (for example `tinycld@pbs!backup`) and give it
   the **DatastoreBackup** and **DatastoreReader** roles on the datastore.
2. Copy the server's certificate fingerprint from the PBS dashboard.
3. Open **Settings → Backups** and fill in the **Proxmox Backup Server** card:
   server, fingerprint, datastore, token ID and secret.
4. Optional: choose **Generate a key** to encrypt the backups. Save a copy of
   the key somewhere other than this server and PBS. If you lose it, nobody
   can read the backups.
5. Choose **Test connection**, then **Save**. Turn on **Back up on this
   schedule** to run it every day at 03:00 (server time), or enter your own
   cron schedule.

tinycld never deletes a snapshot. Set how long PBS keeps them with a prune
job on the datastore.

To restore, owners choose a snapshot under **Restore from the repository**,
or run `tinycld backup restore --snapshot <ref>`. `tinycld backup snapshots`
lists them.

You can also read a snapshot without tinycld:
`proxmox-backup-client restore <snapshot> data.db -` and
`proxmox-backup-client restore <snapshot> storage.tar -` (a normal tar file of
the uploaded files).

## With the command line

See [Command line](help://core:command-line) to install the CLI and sign in.

- `tinycld backup create --out ./backup.age` streams the backup to a file on
  your computer. `--out -` writes to standard output, for piping to another
  tool:

  ```
  tinycld backup create --out - | aws s3 cp - s3://my-bucket/backup.age
  ```

- `tinycld backup create --to '<presigned PUT URL>'` has the server upload the
  backup directly, the same as Settings → Backups.
- `tinycld backup inspect <file or URL>` reads an archive and checks every
  file inside it, without restoring anything. Use it to confirm a backup is
  good before you rely on it.
- `tinycld backup list` shows the ledger: every backup and restore this
  server has run, newest first.

The passphrase is never a flag — a flag would show up in `ps` output and
shell history. Give it one of these ways. The command uses the first one it
finds, in this order:

1. `--passphrase-file <path>` reads it from a file.
2. The `TINYCLD_BACKUP_PASSPHRASE` environment variable.
3. The command asks you to type it.

The order matters on a machine that has more than one of them: a
`TINYCLD_BACKUP_PASSPHRASE` left in the environment is ignored if you also pass
`--passphrase-file`, and neither one makes the command ask.

Without the passphrase, nobody can read the backup — not even us.

## Restore

Only an owner can restore. Restoring **replaces all current data** with the
backup. Before it does, the server makes a safety copy of the current data. If
the restore fails, **History** shows the key that reads that copy, so you can
restore it. If the restore succeeds, the server deletes the copy and no key is
shown.

1. Open **Settings → Backups → Restore**.
2. Enter a **download URL** for the backup (a presigned GET URL) and the
   passphrase.
3. Confirm that current data is replaced and choose **Restore**.

The app is unavailable while the restore runs: it rebuilds the packages the
backup lists, then stops the server so it starts again with the restored
data. The restored data is applied on that next start. If your server has no
supervisor to start it again, restart it yourself — the History row then says
"Restart the server to complete this restore."

If the download URL expires during a long restore, the History row asks for a
fresh URL and continues where it stopped.

With the command line: `tinycld backup restore --from ./backup.age`, or
`--from '<presigned GET URL>'` to have the server fetch it. The command asks
for the passphrase, then confirms before it replaces any data — skip the
confirmation with `--yes` for scripts.

## Self-hosted servers

A Docker self-host restores exactly as the steps above describe. A single
binary cannot rebuild packages: it restores when the backup's package set
matches the binary's, and refuses otherwise. `tinycld backup restore --force`
restores the data anyway and lets the binary apply any pending migrations;
packages the binary lacks stay unavailable.

Settings managed outside the organization (error reporting, web push, mail
sending, when a provider manages them) are not part of a backup. Enter them again
after restoring onto a different server.

## Limits

One backup or restore runs at a time, and never during a package install.
Manual backups are limited to a daily number per organization.

The server refuses a backup or a restore that does not fit on the disk, and
tells you how much space it needs. A restore needs room for the backup file,
a safety copy of the current data, and the current data itself.

The safety copy from the most recent failed restore is kept until the next
restore starts. Copies from earlier failed restores are removed then.
