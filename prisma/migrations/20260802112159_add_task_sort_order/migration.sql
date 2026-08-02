-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Task" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "duration" INTEGER NOT NULL DEFAULT 30,
    "day" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "dueDate" DATETIME,
    "houseId" TEXT NOT NULL,
    "assigneeId" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Task_houseId_fkey" FOREIGN KEY ("houseId") REFERENCES "House" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Task_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "Member" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Task_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "Member" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Task" ("assigneeId", "createdAt", "createdById", "day", "description", "dueDate", "duration", "houseId", "id", "priority", "status", "title", "updatedAt") SELECT "assigneeId", "createdAt", "createdById", "day", "description", "dueDate", "duration", "houseId", "id", "priority", "status", "title", "updatedAt" FROM "Task";
DROP TABLE "Task";
ALTER TABLE "new_Task" RENAME TO "Task";
CREATE INDEX "Task_houseId_day_idx" ON "Task"("houseId", "day");
CREATE INDEX "Task_assigneeId_idx" ON "Task"("assigneeId");
-- Backfill: give existing tasks a stable per-day order (by createdAt).
UPDATE "Task" SET "sortOrder" = (
    SELECT COUNT(*) FROM "Task" AS t2
    WHERE t2."day" = "Task"."day"
      AND (t2."createdAt" < "Task"."createdAt" OR (t2."createdAt" = "Task"."createdAt" AND t2."id" <= "Task"."id"))
);
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
