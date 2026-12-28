CREATE TYPE "public"."lead_channel" AS ENUM('whatsapp', 'phone', 'email', 'referral', 'web', 'other');--> statement-breakpoint
CREATE TYPE "public"."lead_outcome" AS ENUM('pending', 'won', 'lost', 'disqualified');--> statement-breakpoint
CREATE TYPE "public"."lead_status" AS ENUM('new', 'contacted', 'qualified', 'proposal', 'won', 'lost');--> statement-breakpoint
CREATE TYPE "public"."session_status" AS ENUM('active', 'completed');--> statement-breakpoint
CREATE TYPE "public"."shopping_list_kind" AS ENUM('to_buy', 'usual');--> statement-breakpoint
CREATE TYPE "public"."task_remind_mode" AS ENUM('daily', 'on_date');--> statement-breakpoint
CREATE TYPE "public"."task_status" AS ENUM('open', 'done', 'archived');--> statement-breakpoint
CREATE TABLE "ai_calls" (
	"id" serial PRIMARY KEY NOT NULL,
	"session_key" text NOT NULL,
	"conversation_id" text,
	"chat_id" text NOT NULL,
	"request_id" text NOT NULL,
	"model" text NOT NULL,
	"system_prompt" text NOT NULL,
	"messages" jsonb NOT NULL,
	"response_text" text NOT NULL,
	"tool_calls" jsonb,
	"prompt_tokens" integer NOT NULL,
	"completion_tokens" integer NOT NULL,
	"cache_read_input_tokens" integer DEFAULT 0 NOT NULL,
	"cache_creation_input_tokens" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"phone" text PRIMARY KEY NOT NULL,
	"name" text,
	"email" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "clients_phone_digits" CHECK ("clients"."phone" ~ '^[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
CREATE TABLE "contact_suppressions" (
	"phone" text PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp NOT NULL,
	CONSTRAINT "contact_suppressions_phone_digits" CHECK ("contact_suppressions"."phone" ~ '^[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" text PRIMARY KEY NOT NULL,
	"lead_id" text NOT NULL,
	"body" text NOT NULL,
	"channel" "lead_channel",
	"occurred_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_dates" (
	"date" date PRIMARY KEY NOT NULL,
	"start_time" text,
	"end_time" text,
	"label" text,
	"note" text,
	"sold_out" boolean DEFAULT false NOT NULL,
	"held_by_hand" integer,
	"seats" integer,
	"price_ils" integer,
	"price_includes_vat" boolean,
	"venue" text,
	"cancellation" text,
	"prep_date" date,
	"prep_start_time" text,
	"published" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"updated_by" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_signups" (
	"signup_id" text PRIMARY KEY NOT NULL,
	"lead_id" text,
	"phone" text NOT NULL,
	"event_date" date NOT NULL,
	"welcome_status" text DEFAULT 'pending' NOT NULL,
	"welcome_message_id" text,
	"welcome_error" text,
	"first_reply_at" timestamp,
	"name" text,
	"attendance" text,
	"attendance_marked_at" timestamp,
	"cancelled_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "event_signups_phone_digits" CHECK ("event_signups"."phone" ~ '^[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
CREATE TABLE "inbound_messages" (
	"message_id" text PRIMARY KEY NOT NULL,
	"received_at" timestamp DEFAULT now() NOT NULL,
	"payload" jsonb,
	"done_at" timestamp,
	"retried_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "lead_ad_referrals" (
	"id" text PRIMARY KEY NOT NULL,
	"lead_id" text NOT NULL,
	"ad_id" text NOT NULL,
	"source_type" text NOT NULL,
	"ctwa_clid" text,
	"headline" text,
	"message_id" text NOT NULL,
	"received_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "lead_ad_referrals_message_id_unique" UNIQUE("message_id")
);
--> statement-breakpoint
CREATE TABLE "lead_events" (
	"id" text PRIMARY KEY NOT NULL,
	"lead_id" text NOT NULL,
	"at" timestamp DEFAULT now() NOT NULL,
	"actor" text NOT NULL,
	"kind" text NOT NULL,
	"changes" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"company" text,
	"phone" text,
	"email" text,
	"status" "lead_status" DEFAULT 'new' NOT NULL,
	"outcome" "lead_outcome",
	"channel" "lead_channel" DEFAULT 'whatsapp' NOT NULL,
	"estimated_value" integer,
	"owner_id" text,
	"business_description" text,
	"summary" text,
	"responsible" text DEFAULT 'assistant' NOT NULL,
	"notes" text,
	"next_follow_up_at" timestamp,
	"source" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meta_lead_inbox" (
	"leadgen_id" text PRIMARY KEY NOT NULL,
	"page_id" text NOT NULL,
	"form_id" text,
	"ad_id" text,
	"platform" text,
	"meta_created_time" timestamp,
	"received_at" timestamp NOT NULL,
	"ingest_status" text DEFAULT 'received' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp,
	"last_error" text,
	"field_data" jsonb,
	"lead_id" text,
	"lead_created" boolean,
	"outreach_status" text DEFAULT 'pending' NOT NULL,
	"outreach_attempts" integer DEFAULT 0 NOT NULL,
	"outreach_message_id" text,
	"outreach_error" text,
	"send_after" timestamp,
	"claimed_at" timestamp,
	"first_reply_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "notification_deliveries" (
	"recipient_phone" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"sent_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "notification_deliveries_recipient_phone_dedupe_key_pk" PRIMARY KEY("recipient_phone","dedupe_key"),
	CONSTRAINT "notification_deliveries_recipient_phone_digits" CHECK ("notification_deliveries"."recipient_phone" ~ '^[1-9][0-9]{7,14}$' or "notification_deliveries"."recipient_phone" in ('owed', '__telegram__'))
);
--> statement-breakpoint
CREATE TABLE "operator_customer_mode" (
	"operator_phone" text PRIMARY KEY NOT NULL,
	"enabled_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "operator_customer_mode_operator_phone_digits" CHECK ("operator_customer_mode"."operator_phone" ~ '^[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
CREATE TABLE "owner_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"phone" text NOT NULL,
	"request" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"notified_at" timestamp,
	CONSTRAINT "owner_requests_phone_digits" CHECK ("owner_requests"."phone" ~ '^[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
CREATE TABLE "session_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"session_key" text NOT NULL,
	"conversation_id" text,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"by_model" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"key" text PRIMARY KEY NOT NULL,
	"phone_number" text NOT NULL,
	"chat_id" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"last_active_at" timestamp DEFAULT now() NOT NULL,
	"bot_paused_at" timestamp,
	"instance_id" text DEFAULT 'main' NOT NULL,
	"detected_lang" text,
	"status" "session_status" DEFAULT 'active' NOT NULL,
	"completed_at" timestamp,
	"conversation_id" text DEFAULT gen_random_uuid()::text NOT NULL,
	"booked_meeting" jsonb,
	CONSTRAINT "sessions_phone_number_digits" CHECK ("sessions"."phone_number" ~ '^[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"id" text PRIMARY KEY DEFAULT 'global' NOT NULL,
	"ai_conversation_enabled" boolean DEFAULT true NOT NULL,
	"meta_leads_auto_reply_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shopping_items" (
	"id" text PRIMARY KEY NOT NULL,
	"list" "shopping_list_kind" NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"note" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_digest_subscriptions" (
	"recipient_phone" text PRIMARY KEY NOT NULL,
	"digest_time" time DEFAULT '08:00:00' NOT NULL,
	"digest_timezone" text NOT NULL,
	"last_sent_on" date,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "task_digest_subscriptions_recipient_phone_digits" CHECK ("task_digest_subscriptions"."recipient_phone" ~ '^[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"body" text NOT NULL,
	"status" "task_status" DEFAULT 'open' NOT NULL,
	"created_by_phone" text NOT NULL,
	"owner_phone" text,
	"remind_mode" "task_remind_mode" DEFAULT 'daily' NOT NULL,
	"remind_on" date,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"done_at" timestamp,
	"archived_at" timestamp,
	CONSTRAINT "tasks_created_by_phone_digits" CHECK ("tasks"."created_by_phone" ~ '^[1-9][0-9]{7,14}$'),
	CONSTRAINT "tasks_owner_phone_digits" CHECK ("tasks"."owner_phone" ~ '^[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
ALTER TABLE "ai_calls" ADD CONSTRAINT "ai_calls_session_key_sessions_key_fk" FOREIGN KEY ("session_key") REFERENCES "public"."sessions"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_signups" ADD CONSTRAINT "event_signups_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_ad_referrals" ADD CONSTRAINT "lead_ad_referrals_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_events" ADD CONSTRAINT "lead_events_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_messages" ADD CONSTRAINT "session_messages_session_key_sessions_key_fk" FOREIGN KEY ("session_key") REFERENCES "public"."sessions"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversations_lead_id_occurred_at_idx" ON "conversations" USING btree ("lead_id","occurred_at");--> statement-breakpoint
CREATE INDEX "event_signups_phone_idx" ON "event_signups" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "lead_ad_referrals_lead_received_idx" ON "lead_ad_referrals" USING btree ("lead_id","received_at");--> statement-breakpoint
CREATE INDEX "lead_ad_referrals_ad_id_idx" ON "lead_ad_referrals" USING btree ("ad_id");--> statement-breakpoint
CREATE INDEX "lead_events_lead_id_at_idx" ON "lead_events" USING btree ("lead_id","at");--> statement-breakpoint
CREATE INDEX "leads_status_idx" ON "leads" USING btree ("status");--> statement-breakpoint
CREATE INDEX "leads_next_follow_up_at_idx" ON "leads" USING btree ("next_follow_up_at");--> statement-breakpoint
CREATE INDEX "leads_responsible_idx" ON "leads" USING btree ("responsible");--> statement-breakpoint
CREATE INDEX "leads_source_idx" ON "leads" USING btree ("source");--> statement-breakpoint
CREATE INDEX "meta_lead_inbox_ingest_idx" ON "meta_lead_inbox" USING btree ("ingest_status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "meta_lead_inbox_outreach_idx" ON "meta_lead_inbox" USING btree ("outreach_status","send_after");--> statement-breakpoint
CREATE INDEX "meta_lead_inbox_lead_id_idx" ON "meta_lead_inbox" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "meta_lead_inbox_received_at_idx" ON "meta_lead_inbox" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "session_messages_by_model_idx" ON "session_messages" USING btree ("session_key") WHERE "session_messages"."by_model";--> statement-breakpoint
CREATE UNIQUE INDEX "shopping_items_list_normalized_name_idx" ON "shopping_items" USING btree ("list","normalized_name");--> statement-breakpoint
CREATE INDEX "tasks_status_idx" ON "tasks" USING btree ("status");