-- AlterTable
ALTER TABLE "rooms" ADD COLUMN     "allowed_user_types" "UserType"[] DEFAULT ARRAY[]::"UserType"[];
