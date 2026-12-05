-- AlterTable
ALTER TABLE "Item" ADD COLUMN "autoLabeledAt" DATETIME;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ItemLabel" (
    "itemId" TEXT NOT NULL,
    "labelId" TEXT NOT NULL,
    "origin" TEXT NOT NULL DEFAULT 'manual',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("itemId", "labelId"),
    CONSTRAINT "ItemLabel_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "Item" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ItemLabel_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "Label" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_ItemLabel" ("itemId", "labelId", "createdAt", "origin")
SELECT "itemId", "labelId", "createdAt", 'manual' FROM "ItemLabel";
DROP TABLE "ItemLabel";
ALTER TABLE "new_ItemLabel" RENAME TO "ItemLabel";
CREATE INDEX "ItemLabel_labelId_idx" ON "ItemLabel"("labelId");
CREATE INDEX "ItemLabel_origin_idx" ON "ItemLabel"("origin");
CREATE INDEX "Item_autoLabeledAt_idx" ON "Item"("autoLabeledAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
