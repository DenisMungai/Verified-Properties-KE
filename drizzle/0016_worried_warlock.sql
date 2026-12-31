CREATE TABLE "email_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"webhook_id" text NOT NULL,
	"event_type" text NOT NULL,
	"bounce_type" text,
	"bounce_sub_type" text,
	"resend_email_id" text NOT NULL,
	"recipient_masked" text NOT NULL,
	"subject" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_events_webhook_id_unique" UNIQUE("webhook_id"),
	CONSTRAINT "email_events_type_valid" CHECK ("email_events"."event_type" in ('bounced', 'complained')),
	CONSTRAINT "email_events_subject_length" CHECK (char_length("email_events"."subject") <= 200),
	CONSTRAINT "email_events_webhook_id_length" CHECK (char_length("email_events"."webhook_id") between 1 and 200)
);
--> statement-breakpoint
CREATE INDEX "email_events_created_idx" ON "email_events" USING btree ("created_at");--> statement-breakpoint
-- Hand-written; drizzle-kit does not track anything below this line.
-- Append-only email delivery log: reuse the 0001 trigger function.
CREATE TRIGGER "email_events_append_only" BEFORE UPDATE OR DELETE ON "email_events"
FOR EACH ROW EXECUTE FUNCTION "reject_audit_log_change"();
