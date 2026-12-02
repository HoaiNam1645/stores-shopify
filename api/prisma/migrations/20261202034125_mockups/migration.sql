-- CreateTable
CREATE TABLE "mockup_scenes" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "base_key" TEXT NOT NULL,
    "thumb_key" TEXT NOT NULL,
    "mask_key" TEXT,
    "overlay_key" TEXT,
    "slots" JSONB NOT NULL DEFAULT '[]',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mockup_scenes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mockup_designs" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "thumb_key" TEXT NOT NULL,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mockup_designs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mockup_renders" (
    "id" TEXT NOT NULL,
    "scene_id" TEXT,
    "scene_name" TEXT NOT NULL,
    "designs" JSONB NOT NULL,
    "filename" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,
    "ms" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "thumb_key" TEXT NOT NULL,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mockup_renders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mockup_designs_created_at_idx" ON "mockup_designs"("created_at");

-- CreateIndex
CREATE INDEX "mockup_renders_created_at_idx" ON "mockup_renders"("created_at");

-- CreateIndex
CREATE INDEX "mockup_renders_scene_id_idx" ON "mockup_renders"("scene_id");

-- AddForeignKey
ALTER TABLE "mockup_renders" ADD CONSTRAINT "mockup_renders_scene_id_fkey" FOREIGN KEY ("scene_id") REFERENCES "mockup_scenes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
