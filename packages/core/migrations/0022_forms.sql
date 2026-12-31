-- ferrobase migration, format 1
-- up
CREATE INDEX "ix_core_form_submission_files:size" ON "core_form_submission_files" ("size");
-- down
DROP INDEX "ix_core_form_submission_files:size";
