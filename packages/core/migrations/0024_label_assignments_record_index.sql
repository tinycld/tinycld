-- ferrobase migration, format 1
-- up
CREATE INDEX "ix_core_label_assignments:collection,record_id" ON "core_label_assignments" ("collection", "record_id");
-- down
DROP INDEX "ix_core_label_assignments:collection,record_id";
