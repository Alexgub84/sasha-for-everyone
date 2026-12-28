CREATE INDEX "ai_calls_created_at_idx" ON "ai_calls" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "owner_requests_phone_notified_at_idx" ON "owner_requests" USING btree ("phone","notified_at");--> statement-breakpoint
CREATE INDEX "session_messages_episode_idx" ON "session_messages" USING btree ("session_key","conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "sessions_status_last_active_at_idx" ON "sessions" USING btree ("status","last_active_at");