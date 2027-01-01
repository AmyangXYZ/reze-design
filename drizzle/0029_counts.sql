ALTER TABLE "library_items" ADD COLUMN "view_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "library_items" ADD COLUMN "export_count" integer DEFAULT 0 NOT NULL;