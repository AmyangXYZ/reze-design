CREATE TABLE "old_handles" (
	"handle" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"forward" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "old_handles" ADD CONSTRAINT "old_handles_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;