-- Every text column is sized to its field limit (backend/src/utils/fieldLimits.js):
-- names, titles, places, labels and remarks 255; emails 254; student numbers 20;
-- suffixes 10. Officers' full names written onto financial records (first,
-- middle and last name plus suffix) can be longer than 255, so they are TEXT.

-- AlterTable
ALTER TABLE `User`
    MODIFY `studentNumber` VARCHAR(20) NULL,
    MODIFY `email` VARCHAR(254) NOT NULL;

-- AlterTable
ALTER TABLE `Member`
    MODIFY `firstName` VARCHAR(255) NOT NULL,
    MODIFY `middleName` VARCHAR(255) NULL,
    MODIFY `lastName` VARCHAR(255) NOT NULL,
    MODIFY `suffix` VARCHAR(10) NULL;

-- AlterTable
ALTER TABLE `PendingRegistration`
    MODIFY `firstName` VARCHAR(255) NOT NULL,
    MODIFY `middleName` VARCHAR(255) NULL,
    MODIFY `lastName` VARCHAR(255) NOT NULL,
    MODIFY `suffix` VARCHAR(10) NULL,
    MODIFY `studentNumber` VARCHAR(20) NOT NULL,
    MODIFY `email` VARCHAR(254) NOT NULL;

-- AlterTable
ALTER TABLE `FundCategory`
    MODIFY `name` VARCHAR(255) NOT NULL;

-- AlterTable
ALTER TABLE `Disbursement`
    MODIFY `name` VARCHAR(255) NOT NULL,
    MODIFY `purposeOfFund` VARCHAR(255) NOT NULL,
    MODIFY `titleOfActivities` VARCHAR(255) NOT NULL,
    MODIFY `disbursedBy` TEXT NOT NULL,
    MODIFY `disbursedByPosition` VARCHAR(255) NOT NULL,
    MODIFY `approvedBy` TEXT NOT NULL,
    MODIFY `approvedByPosition` VARCHAR(255) NOT NULL,
    MODIFY `receivedBy` VARCHAR(255) NOT NULL,
    MODIFY `receivedByPosition` VARCHAR(255) NOT NULL;

-- AlterTable
ALTER TABLE `ReturnFund`
    MODIFY `receivedFrom` VARCHAR(255) NOT NULL,
    MODIFY `refundedBy` VARCHAR(255) NOT NULL,
    MODIFY `refundedByPosition` VARCHAR(255) NOT NULL,
    MODIFY `receivedBy` TEXT NOT NULL,
    MODIFY `receivedByPosition` VARCHAR(255) NOT NULL,
    MODIFY `auditedBy` TEXT NOT NULL,
    MODIFY `auditedByPosition` VARCHAR(255) NOT NULL,
    MODIFY `approvedBy` TEXT NOT NULL,
    MODIFY `approvedByPosition` VARCHAR(255) NOT NULL;

-- AlterTable
ALTER TABLE `Audit`
    MODIFY `remarks` VARCHAR(255) NULL;

-- AlterTable
ALTER TABLE `Event`
    MODIFY `title` VARCHAR(255) NOT NULL,
    MODIFY `location` VARCHAR(255) NOT NULL,
    MODIFY `proponent` VARCHAR(255) NOT NULL,
    MODIFY `googleFormUrl` VARCHAR(255) NULL;

-- AlterTable
ALTER TABLE `PendingEmailChange`
    MODIFY `newEmail` VARCHAR(254) NOT NULL;

-- AlterTable
ALTER TABLE `DocumentItem`
    MODIFY `name` VARCHAR(255) NOT NULL;

-- AlterTable
ALTER TABLE `Certificate`
    MODIFY `revokeReason` VARCHAR(255) NULL;

-- AlterTable
ALTER TABLE `MembersListEntry`
    MODIFY `studentNumber` VARCHAR(20) NOT NULL,
    MODIFY `lastName` VARCHAR(255) NOT NULL;

-- AlterTable
ALTER TABLE `Notification`
    MODIFY `title` VARCHAR(255) NOT NULL;

-- AlterTable
ALTER TABLE `Announcement`
    MODIFY `title` VARCHAR(255) NOT NULL;

-- AlterTable
ALTER TABLE `AdviserInvite`
    MODIFY `email` VARCHAR(254) NOT NULL,
    MODIFY `firstName` VARCHAR(255) NOT NULL,
    MODIFY `lastName` VARCHAR(255) NOT NULL,
    MODIFY `suffix` VARCHAR(10) NULL;
