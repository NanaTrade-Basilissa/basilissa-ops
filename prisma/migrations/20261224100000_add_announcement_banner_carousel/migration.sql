-- Support swipeable multi-banner urgent hero carousel with optional image or custom background color.
ALTER TABLE "announcements" ADD COLUMN "bannerImageUrl" TEXT;
ALTER TABLE "announcements" ADD COLUMN "bannerBgColor" TEXT;

-- Drop the single-active-banner partial unique index so multiple urgent banners
-- can stay pinned concurrently in the mobile hero carousel.
DROP INDEX IF EXISTS "announcements_one_active_urgent";
