DO $$ BEGIN CREATE TYPE "ContractPayoutStatus" AS ENUM ('PENDING', 'PAID', 'EXEMPT'); EXCEPTION WHEN duplicate_object THEN null; END $$;

ALTER TABLE "Contract" ADD COLUMN IF NOT EXISTS "doculocPayoutStatus" "ContractPayoutStatus" NOT NULL DEFAULT 'PENDING';
ALTER TABLE "Contract" ADD COLUMN IF NOT EXISTS "doculocPayoutAmount" DECIMAL(65,30);
ALTER TABLE "Contract" ADD COLUMN IF NOT EXISTS "doculocPayoutAt" TIMESTAMP(3);
ALTER TABLE "Contract" ADD COLUMN IF NOT EXISTS "doculocPayoutById" TEXT;

ALTER TABLE "Contract" ADD COLUMN IF NOT EXISTS "partnerPayoutStatus" "ContractPayoutStatus" NOT NULL DEFAULT 'PENDING';
ALTER TABLE "Contract" ADD COLUMN IF NOT EXISTS "partnerPayoutAmount" DECIMAL(65,30);
ALTER TABLE "Contract" ADD COLUMN IF NOT EXISTS "partnerPayoutAt" TIMESTAMP(3);
ALTER TABLE "Contract" ADD COLUMN IF NOT EXISTS "partnerPayoutById" TEXT;
