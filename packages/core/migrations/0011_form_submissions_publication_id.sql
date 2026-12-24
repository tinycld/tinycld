-- ferrobase migration, format 1
-- up
CREATE INDEX "ix_core_form_submissions:publication,id" ON "core_form_submissions" ("publication", "id");
-- down
DROP INDEX "ix_core_form_submissions:publication,id";
