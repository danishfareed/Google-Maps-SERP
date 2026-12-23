CREATE TABLE IF NOT EXISTS "Scan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "keyword" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "centerLat" REAL NOT NULL,
    "centerLng" REAL NOT NULL,
    "radius" REAL NOT NULL,
    "gridSize" INTEGER NOT NULL DEFAULT 3,
    "shape" TEXT NOT NULL DEFAULT 'SQUARE',
    "customPoints" TEXT,
    "frequency" TEXT NOT NULL DEFAULT 'ONCE',
    "nextRun" DATETIME,
    "businessName" TEXT,
    "placeId" TEXT,
    "currentRunId" TEXT
);

CREATE TABLE IF NOT EXISTS "Result" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scanId" TEXT NOT NULL,
    "runId" TEXT,
    "runAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lat" REAL NOT NULL,
    "lng" REAL NOT NULL,
    "rank" INTEGER,
    "targetName" TEXT,
    "placeId" TEXT,
    "cid" TEXT,
    "topResults" TEXT NOT NULL,
    "capturedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Result_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "Scan" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Proxy" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL,
    "username" TEXT,
    "password" TEXT,
    "type" TEXT NOT NULL DEFAULT 'RESIDENTIAL',
    "enabled" BOOLEAN NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'UNTESTED',
    "lastTestedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "Alert" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read" BOOLEAN NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "GlobalSetting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "SystemLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "level" TEXT NOT NULL DEFAULT 'INFO',
    "message" TEXT NOT NULL,
    "source" TEXT,
    "details" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "Webhook" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "url" TEXT NOT NULL,
    "events" TEXT NOT NULL,
    "secret" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT 1,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "GridPreset" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "centerLat" REAL NOT NULL,
    "centerLng" REAL NOT NULL,
    "radius" REAL NOT NULL,
    "gridSize" INTEGER NOT NULL DEFAULT 3,
    "shape" TEXT NOT NULL DEFAULT 'SQUARE',
    "customPoints" TEXT,
    "locationName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "SavedBusiness" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "placeId" TEXT,
    "address" TEXT,
    "phone" TEXT,
    "website" TEXT,
    "category" TEXT,
    "googleUrl" TEXT,
    "lat" REAL,
    "lng" REAL,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "ReviewAnalysis" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "businessName" TEXT NOT NULL,
    "businessUrl" TEXT NOT NULL,
    "placeId" TEXT,
    "totalReviews" INTEGER NOT NULL DEFAULT 0,
    "averageRating" REAL NOT NULL DEFAULT 0,
    "analysisData" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "currentRunId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "Review" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "analysisId" TEXT NOT NULL,
    "runId" TEXT,
    "runAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewerName" TEXT NOT NULL,
    "reviewerUrl" TEXT,
    "reviewImage" TEXT,
    "reviewCount" INTEGER,
    "photoCount" INTEGER,
    "rating" INTEGER NOT NULL,
    "text" TEXT,
    "publishedDate" TEXT,
    "responseText" TEXT,
    "responseDate" TEXT,
    "sentimentScore" REAL,
    "sentimentLabel" TEXT,
    "isLikelyFake" BOOLEAN NOT NULL DEFAULT 0,
    "fakeScore" REAL,
    "analysisBlob" TEXT,
    CONSTRAINT "Review_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "ReviewAnalysis" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Indexes
CREATE INDEX IF NOT EXISTS "Scan_status_idx" ON "Scan"("status");
CREATE INDEX IF NOT EXISTS "Scan_createdAt_idx" ON "Scan"("createdAt");
CREATE INDEX IF NOT EXISTS "Scan_nextRun_idx" ON "Scan"("nextRun");
CREATE INDEX IF NOT EXISTS "Result_scanId_idx" ON "Result"("scanId");
CREATE INDEX IF NOT EXISTS "Result_scanId_runId_idx" ON "Result"("scanId", "runId");
CREATE UNIQUE INDEX IF NOT EXISTS "Proxy_host_port_key" ON "Proxy"("host", "port");
CREATE INDEX IF NOT EXISTS "Alert_read_idx" ON "Alert"("read");
CREATE INDEX IF NOT EXISTS "Alert_scanId_idx" ON "Alert"("scanId");
CREATE UNIQUE INDEX IF NOT EXISTS "GlobalSetting_key_key" ON "GlobalSetting"("key");
CREATE INDEX IF NOT EXISTS "Webhook_enabled_idx" ON "Webhook"("enabled");
CREATE INDEX IF NOT EXISTS "GridPreset_name_idx" ON "GridPreset"("name");
CREATE INDEX IF NOT EXISTS "SavedBusiness_name_idx" ON "SavedBusiness"("name");
CREATE INDEX IF NOT EXISTS "ReviewAnalysis_status_idx" ON "ReviewAnalysis"("status");
CREATE INDEX IF NOT EXISTS "ReviewAnalysis_createdAt_idx" ON "ReviewAnalysis"("createdAt");
CREATE INDEX IF NOT EXISTS "Review_analysisId_idx" ON "Review"("analysisId");
CREATE INDEX IF NOT EXISTS "Review_analysisId_runId_idx" ON "Review"("analysisId", "runId");

-- Prisma migrations table (so Prisma client doesn't complain)
CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "checksum" TEXT NOT NULL,
    "finished_at" DATETIME,
    "migration_name" TEXT NOT NULL,
    "logs" TEXT,
    "rolled_back_at" DATETIME,
    "started_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "applied_steps_count" INTEGER NOT NULL DEFAULT 0
);
