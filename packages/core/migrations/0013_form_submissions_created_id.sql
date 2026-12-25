-- ferrobase migration, format 1
-- up
DROP INDEX "ix_core_form_submissions:publication,created";
CREATE INDEX "ix_core_form_submissions:publication,created,id" ON "core_form_submissions" ("publication", "created", "id");
-- down
DROP INDEX "ix_core_form_submissions:publication,created,id";
CREATE INDEX "ix_core_form_submissions:publication,created" ON "core_form_submissions" ("publication", "created");
