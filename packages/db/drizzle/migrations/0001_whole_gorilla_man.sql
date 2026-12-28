CREATE TABLE "business_settings" (
	"version" integer PRIMARY KEY NOT NULL,
	"document" jsonb NOT NULL,
	"saved_by" text NOT NULL,
	"saved_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instruction_defaults" (
	"key" text NOT NULL,
	"lang" text NOT NULL,
	"version" integer NOT NULL,
	"hash" text NOT NULL,
	"body" text NOT NULL,
	"module" text NOT NULL,
	"channel" text NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"editable" boolean NOT NULL,
	"placeholders" jsonb NOT NULL,
	"required_tokens" jsonb NOT NULL,
	"current" boolean DEFAULT true NOT NULL,
	CONSTRAINT "instruction_defaults_key_lang_version_pk" PRIMARY KEY("key","lang","version")
);
--> statement-breakpoint
CREATE TABLE "instruction_override_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"lang" text NOT NULL,
	"previous_text" text,
	"new_text" text,
	"changed_by" text NOT NULL,
	"changed_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instruction_overrides" (
	"key" text NOT NULL,
	"lang" text NOT NULL,
	"text" text NOT NULL,
	"based_on_default_hash" text NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "instruction_overrides_key_lang_pk" PRIMARY KEY("key","lang")
);
--> statement-breakpoint
CREATE INDEX "instruction_override_history_key_lang_changed_idx" ON "instruction_override_history" USING btree ("key","lang","changed_at");