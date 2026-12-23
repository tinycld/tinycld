-- ferrobase migration, format 1
-- up
CREATE TABLE "core_comment_mentions" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "comment_collection" TEXT NOT NULL,
    "comment_id" TEXT NOT NULL,
    "created_at" INTEGER NOT NULL CONSTRAINT "ck_core_comment_mentions_created_at" CHECK ("created_at" BETWEEN -8640000000000000 AND 8640000000000000),
    "mentioned_user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "target_collection" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_comment_mentions:comment_collection,comment_id,mentioned_user" ON "core_comment_mentions" ("comment_collection", "comment_id", "mentioned_user");
CREATE INDEX "ix_core_comment_mentions:_seq" ON "core_comment_mentions" ("_seq");
CREATE TABLE "core_notifications" (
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
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_core_notifications:user,is_dismissed,created_at" ON "core_notifications" ("user", "is_dismissed", "created_at");
CREATE INDEX "ix_core_notifications:record_collection,record_id" ON "core_notifications" ("record_collection", "record_id");
CREATE INDEX "ix_core_notifications:_seq" ON "core_notifications" ("_seq");
-- down
-- This step loses the data of: core_comment_mentions, core_notifications
DROP TABLE "core_comment_mentions";
DROP TABLE "core_notifications";
