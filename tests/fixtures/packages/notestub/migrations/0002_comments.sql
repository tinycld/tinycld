-- ferrobase migration, format 1
-- up
CREATE TABLE "notestub_comments" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "author" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
    "author_name" TEXT,
    "body" TEXT NOT NULL,
    "created_at" INTEGER NOT NULL CONSTRAINT "ck_notestub_comments_created_at" CHECK ("created_at" BETWEEN -8640000000000000 AND 8640000000000000),
    "note" TEXT NOT NULL REFERENCES "notestub_notes"("id") ON DELETE CASCADE,
    "parent_id" TEXT REFERENCES "notestub_comments"("id") ON DELETE CASCADE,
    "place" TEXT NOT NULL,
    "resolved_at" INTEGER CONSTRAINT "ck_notestub_comments_resolved_at" CHECK ("resolved_at" BETWEEN -8640000000000000 AND 8640000000000000),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_notestub_comments:note,id" ON "notestub_comments" ("note", "id");
CREATE INDEX "ix_notestub_comments:parent_id" ON "notestub_comments" ("parent_id");
CREATE INDEX "ix_notestub_comments:_seq" ON "notestub_comments" ("_seq");
-- down
-- This step loses the data of: notestub_comments
DROP TABLE "notestub_comments";
