CREATE TABLE "like_folder_items" (
	"folder_id" text NOT NULL,
	"item_id" text NOT NULL,
	CONSTRAINT "like_folder_items_folder_id_item_id_pk" PRIMARY KEY("folder_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "like_folders" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "like_folder_items" ADD CONSTRAINT "like_folder_items_folder_id_like_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."like_folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "like_folder_items" ADD CONSTRAINT "like_folder_items_item_id_library_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."library_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "like_folders" ADD CONSTRAINT "like_folders_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "like_folder_items_item_idx" ON "like_folder_items" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "like_folders_name_idx" ON "like_folders" USING btree ("user_id","kind","name");