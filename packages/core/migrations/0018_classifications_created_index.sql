-- ferrobase migration, format 1
-- up
CREATE INDEX "ix_core_classifications:created" ON "core_classifications" ("created");
-- down
DROP INDEX "ix_core_classifications:created";
