ALTER TABLE "segments" ADD COLUMN "price_as" text;--> statement-breakpoint
ALTER TABLE "stations" ADD COLUMN "price_as" text;--> statement-breakpoint
ALTER TABLE "stations" ADD COLUMN "price_as_day" text;--> statement-breakpoint
-- Owner's rule: 40 minutes or more of an hour count as a whole hour, less is charged by the minute
-- (0:30 -> 30 min, 0:40 -> 1 h, 1:20 -> 1 h 20, 1:40 -> 2 h). Under one minute stays free.
UPDATE "branches"
SET "settings" = jsonb_set(
  "settings",
  '{billing}',
  COALESCE("settings" -> 'billing', '{}'::jsonb)
    || '{"graceMinutes": 1, "minimumMinutes": 0, "roundingMinutes": 60, "roundingMode": "after", "roundingThresholdMinutes": 40}'::jsonb,
  true
);
