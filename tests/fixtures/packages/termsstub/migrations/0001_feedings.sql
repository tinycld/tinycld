-- ferrobase migration, format 1
-- up
CREATE TABLE "termsstub_feedings" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "food" TEXT NOT NULL,
    "owner" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_termsstub_feedings:owner" ON "termsstub_feedings" ("owner");
CREATE INDEX "ix_termsstub_feedings:_seq" ON "termsstub_feedings" ("_seq");
-- down
-- This step loses the data of: termsstub_feedings
DROP TABLE "termsstub_feedings";
