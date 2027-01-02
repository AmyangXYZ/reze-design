ALTER TABLE "user" ADD COLUMN "notices_seen_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE INDEX "likes_item_idx" ON "likes" USING btree ("item_id","created_at");