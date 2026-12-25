-- ferrobase migration, format 1
-- up
ALTER TABLE "notestub_notes" ADD COLUMN "body" TEXT;
ALTER TABLE "notestub_notes" ADD COLUMN "image" TEXT CONSTRAINT "ck_notestub_notes_image" CHECK (length("image") = 26);
-- down
-- This step loses the data of: notestub_notes.body, notestub_notes.image
-- This step frees the files of: notestub/notes.image
CREATE TABLE "_new_notestub_notes" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "owner" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
    "title" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_notestub_notes" ("id", "owner", "title", "_version", "_seq")
SELECT "id", "owner", "title", "_version", "_seq" FROM "notestub_notes";
DROP TABLE "notestub_notes";
ALTER TABLE "_new_notestub_notes" RENAME TO "notestub_notes";
CREATE INDEX "ix_notestub_notes:_seq" ON "notestub_notes" ("_seq");
