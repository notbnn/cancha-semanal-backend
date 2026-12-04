-- AlterTable
ALTER TABLE "eventos" ADD COLUMN     "pedir_carnet" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "confirmaciones" ADD COLUMN     "carnet" TEXT,
ADD COLUMN     "carnet_extension" TEXT;
