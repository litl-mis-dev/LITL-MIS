-- Members added by the President or VP: no password until the student
-- claims the account from the emailed link.
ALTER TABLE `User` MODIFY `password` VARCHAR(191) NULL,
    ADD COLUMN `addedById` INTEGER NULL,
    ADD COLUMN `claimTokenHash` CHAR(64) NULL,
    ADD COLUMN `claimExpiresAt` DATETIME(3) NULL,
    ADD COLUMN `claimedAt` DATETIME(3) NULL;

-- CreateIndex
CREATE UNIQUE INDEX `User_claimTokenHash_key` ON `User`(`claimTokenHash`);

-- CreateIndex
CREATE INDEX `User_addedById_idx` ON `User`(`addedById`);

-- AddForeignKey
ALTER TABLE `User` ADD CONSTRAINT `User_addedById_fkey` FOREIGN KEY (`addedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
