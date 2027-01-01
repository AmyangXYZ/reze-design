CREATE TABLE "chat_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"tag" text NOT NULL,
	"name" text NOT NULL,
	"image" text,
	"text" text NOT NULL
);
