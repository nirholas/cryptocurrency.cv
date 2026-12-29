-- Copyright 2024-2026 nirholas. All rights reserved.
-- SPDX-License-Identifier: SEE LICENSE IN LICENSE
-- https://github.com/nirholas/free-crypto-news
--
-- This file is part of free-crypto-news.
-- Unauthorized copying, modification, or distribution is strictly prohibited.

-- Migration: Create the tables schema.ts defines but no earlier migration created
-- Created: 2026-12-29

CREATE TABLE IF NOT EXISTS "alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"ticker" varchar(32) NOT NULL,
	"alert_type" varchar(32) NOT NULL,
	"condition" varchar(16) NOT NULL,
	"threshold" real NOT NULL,
	"current_value" real,
	"is_active" boolean DEFAULT true,
	"is_triggered" boolean DEFAULT false,
	"triggered_at" timestamp with time zone,
	"notification_channel" varchar(32) DEFAULT 'push',
	"webhook_url" text,
	"webhook_secret" varchar(256),
	"discord_webhook_url" text,
	"telegram_bot_token" varchar(128),
	"telegram_chat_id" varchar(64),
	"last_delivery_at" timestamp with time zone,
	"last_delivery_status" integer,
	"last_delivery_error" text,
	"meta" jsonb,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_alerts_user" ON "alerts" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_alerts_ticker" ON "alerts" USING btree ("ticker");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_alerts_active" ON "alerts" USING btree ("is_active");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_alerts_type" ON "alerts" USING btree ("alert_type");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_alerts_channel" ON "alerts" USING btree ("notification_channel");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "coins" (
	"id" varchar(128) PRIMARY KEY NOT NULL,
	"symbol" varchar(32) NOT NULL,
	"name" varchar(255) NOT NULL,
	"slug" varchar(255),
	"coingecko_id" varchar(128),
	"coinmarketcap_id" integer,
	"category" varchar(64),
	"chains" text[] DEFAULT '{}'::text[],
	"contract_addresses" jsonb,
	"logo" text,
	"website" text,
	"twitter" varchar(128),
	"description" text,
	"launch_date" timestamp with time zone,
	"is_stablecoin" boolean DEFAULT false,
	"is_wrapped" boolean DEFAULT false,
	"rank" integer,
	"last_updated" timestamp with time zone DEFAULT now(),
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_coins_symbol" ON "coins" USING btree ("symbol");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_coins_coingecko" ON "coins" USING btree ("coingecko_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_coins_category" ON "coins" USING btree ("category");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_coins_rank" ON "coins" USING btree ("rank");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "provider_health" (
	"id" serial PRIMARY KEY NOT NULL,
	"provider" varchar(128) NOT NULL,
	"chain" varchar(64) NOT NULL,
	"circuit_state" varchar(16) DEFAULT 'CLOSED' NOT NULL,
	"is_healthy" boolean DEFAULT true NOT NULL,
	"avg_latency_ms" real,
	"p99_latency_ms" real,
	"success_rate" real,
	"total_requests" integer DEFAULT 0,
	"total_failures" integer DEFAULT 0,
	"last_error" text,
	"last_success_at" timestamp with time zone,
	"last_failure_at" timestamp with time zone,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_provider_health_provider" ON "provider_health" USING btree ("provider");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_provider_health_chain" ON "provider_health" USING btree ("chain");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_provider_health_ts" ON "provider_health" USING btree ("timestamp");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_provider_health_state" ON "provider_health" USING btree ("circuit_state");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "social_metrics" (
	"id" serial PRIMARY KEY NOT NULL,
	"ticker" varchar(32) NOT NULL,
	"source" varchar(64) NOT NULL,
	"social_volume" integer,
	"social_dominance" real,
	"sentiment_score" real,
	"sentiment_label" varchar(32),
	"tweet_volume_24h" integer,
	"reddit_volume_24h" integer,
	"news_volume_24h" integer,
	"galaxy_score" real,
	"alt_rank" integer,
	"contributors" integer,
	"timestamp" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_social_ticker" ON "social_metrics" USING btree ("ticker");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_social_source" ON "social_metrics" USING btree ("source");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_social_ts" ON "social_metrics" USING btree ("timestamp");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_social_ticker_ts" ON "social_metrics" USING btree ("ticker","timestamp");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "notification_preferences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
	"email_enabled" boolean DEFAULT false,
	"email_digest_frequency" varchar(16) DEFAULT 'daily',
	"email_verified" boolean DEFAULT false,
	"push_enabled" boolean DEFAULT true,
	"in_app_enabled" boolean DEFAULT true,
	"quiet_hours_enabled" boolean DEFAULT false,
	"quiet_hours_start" varchar(5) DEFAULT '22:00',
	"quiet_hours_end" varchar(5) DEFAULT '08:00',
	"last_digest_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_notif_prefs_user" ON "notification_preferences" USING btree ("user_id");
