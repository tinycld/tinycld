-- ferrobase migration, format 1
-- up
ALTER TABLE "automationstub_gizmos" ADD COLUMN "twin" TEXT REFERENCES "automationstub_gizmos"("id") ON DELETE SET NULL;
CREATE INDEX "ix_automationstub_gizmos:twin" ON "automationstub_gizmos" ("twin");
-- down
-- This step loses the data of: automationstub_gizmos.twin
CREATE TABLE "_new_automationstub_gizmos" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "label" TEXT,
    "owner" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "private_note" TEXT,
    "shared" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_automationstub_gizmos_shared" CHECK ("shared" IN (0, 1)),
    "title" TEXT NOT NULL,
    "watcher" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_automationstub_gizmos" ("id", "label", "owner", "private_note", "shared", "title", "watcher", "_version", "_seq")
SELECT "id", "label", "owner", "private_note", "shared", "title", "watcher", "_version", "_seq" FROM "automationstub_gizmos";
DROP TABLE "automationstub_gizmos";
ALTER TABLE "_new_automationstub_gizmos" RENAME TO "automationstub_gizmos";
CREATE INDEX "ix_automationstub_gizmos:_seq" ON "automationstub_gizmos" ("_seq");
CREATE INDEX "ix_automationstub_gizmos:owner" ON "automationstub_gizmos" ("owner");
CREATE INDEX "ix_automationstub_gizmos:watcher" ON "automationstub_gizmos" ("watcher");
