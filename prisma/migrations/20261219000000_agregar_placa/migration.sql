-- AlterTable
ALTER TABLE "eventos" ADD COLUMN     "pedir_placa" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "confirmaciones" ADD COLUMN     "placa" TEXT;
