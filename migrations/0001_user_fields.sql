-- ferrobase migration, format 1
-- up
ALTER TABLE "users" ADD COLUMN "avatar" TEXT CONSTRAINT "ck_users_avatar" CHECK (length("avatar") = 26);
ALTER TABLE "users" ADD COLUMN "avatar_color" TEXT;
ALTER TABLE "users" ADD COLUMN "avatar_crop" TEXT;
ALTER TABLE "users" ADD COLUMN "avatar_emoji" TEXT;
ALTER TABLE "users" ADD COLUMN "metadata" TEXT CONSTRAINT "ck_users_metadata" CHECK (json_valid("metadata"));
-- down
-- This step loses the data of: users.avatar, users.avatar_color, users.avatar_crop, users.avatar_emoji, users.metadata
-- This step frees the files of: users.avatar
ALTER TABLE "users" DROP COLUMN "metadata";
ALTER TABLE "users" DROP COLUMN "avatar_emoji";
ALTER TABLE "users" DROP COLUMN "avatar_crop";
ALTER TABLE "users" DROP COLUMN "avatar_color";
ALTER TABLE "users" DROP COLUMN "avatar";
