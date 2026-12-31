-- ferrobase migration, format 1
-- up
ALTER TABLE "core_notifications" ADD COLUMN "push_devices" TEXT;
-- down
-- This step loses the data of: core_notifications.push_devices
CREATE TABLE "_new_core_notifications" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "body" TEXT,
    "created_at" INTEGER NOT NULL CONSTRAINT "ck_core_notifications_created_at" CHECK ("created_at" BETWEEN -8640000000000000 AND 8640000000000000),
    "details" TEXT CONSTRAINT "ck_core_notifications_details" CHECK (json_valid("details")),
    "is_dismissed" INTEGER NOT NULL CONSTRAINT "ck_core_notifications_is_dismissed" CHECK ("is_dismissed" IN (0, 1)),
    "is_read" INTEGER NOT NULL CONSTRAINT "ck_core_notifications_is_read" CHECK ("is_read" IN (0, 1)),
    "package" TEXT NOT NULL,
    "path" TEXT,
    "record_collection" TEXT,
    "record_id" TEXT,
    "title" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0,
    "push_state" TEXT CONSTRAINT "ck_core_notifications_push_state" CHECK ("push_state" IN ('waiting', 'sent', 'no_device', 'refused', 'invalid', 'no_answer', 'expired', 'not_delivered'))
) STRICT;
INSERT INTO "_new_core_notifications" ("id", "body", "created_at", "details", "is_dismissed", "is_read", "package", "path", "record_collection", "record_id", "title", "type", "user", "_version", "_seq", "push_state")
SELECT "id", "body", "created_at", "details", "is_dismissed", "is_read", "package", "path", "record_collection", "record_id", "title", "type", "user", "_version", "_seq", "push_state" FROM "core_notifications";
DROP TABLE "core_notifications";
ALTER TABLE "_new_core_notifications" RENAME TO "core_notifications";
CREATE INDEX "ix_core_notifications:_seq" ON "core_notifications" ("_seq");
CREATE INDEX "ix_core_notifications:record_collection,record_id,id" ON "core_notifications" ("record_collection", "record_id", "id");
CREATE INDEX "ix_core_notifications:user,is_dismissed,created_at" ON "core_notifications" ("user", "is_dismissed", "created_at");
CREATE INDEX "ix_core_notifications:user,is_read,id" ON "core_notifications" ("user", "is_read", "id");
