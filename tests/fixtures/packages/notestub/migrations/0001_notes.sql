-- ferrobase migration, format 1
-- up
CREATE TABLE "notestub_notes" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "owner" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
    "title" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_notestub_notes:_seq" ON "notestub_notes" ("_seq");
-- down
-- This step loses the data of: notestub_notes
DROP TABLE "notestub_notes";
