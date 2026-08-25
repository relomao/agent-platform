-- AlterTable
ALTER TABLE "McpServer" ADD COLUMN     "args" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "command" TEXT,
ADD COLUMN     "envEnc" TEXT,
ALTER COLUMN "url" DROP NOT NULL;
