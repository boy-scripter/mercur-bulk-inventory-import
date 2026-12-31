import { Migration } from "@medusajs/framework/mikro-orm/migrations"

/** Background imports: a queue, progress and rows in batches. */
export class Migration20261231120000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table "inventory_import" drop constraint if exists "inventory_import_status_check";`)
    this.addSql(`alter table "inventory_import" add constraint "inventory_import_status_check" check ("status" in ('queued', 'processing', 'completed', 'failed'));`)
    this.addSql(`alter table "inventory_import" alter column "status" set default 'queued';`)
    // Version 0.1 kept no rows, so an import it left unfinished cannot be continued.
    this.addSql(`update "inventory_import" set "status" = 'failed' where "status" = 'processing';`)
    this.addSql(`alter table "inventory_import"
  add column if not exists "can_create_items" boolean not null default false,
  add column if not exists "claim_token" text null,
  add column if not exists "claimed_until" timestamptz null,
  add column if not exists "total" integer not null default 0;`)
    this.addSql(`update "inventory_import" set "total" = "saved" + "unchanged" + "skipped";`)
    this.addSql(`create index if not exists "IDX_inventory_import_unfinished" on "inventory_import" ("seller_id") where status in ('queued', 'processing') and deleted_at is null;`)

    this.addSql(`create table if not exists "inventory_import_batch" (
  "id" text not null,
  "import_id" text not null,
  "position" integer not null,
  "status" text check ("status" in ('pending', 'saving', 'done')) not null default 'pending',
  "rows" jsonb not null,
  "targets" jsonb not null,
  "skipped_rows" jsonb not null,
  "saved" integer not null default 0,
  "unchanged" integer not null default 0,
  "created_at" timestamptz not null default now(),
  "updated_at" timestamptz not null default now(),
  "deleted_at" timestamptz null,
  constraint "inventory_import_batch_pkey" primary key ("id")
);`)
    this.addSql(`create index if not exists "IDX_inventory_import_batch_deleted_at" on "inventory_import_batch" ("deleted_at") where deleted_at is null;`)
    this.addSql(`create unique index if not exists "IDX_inventory_import_batch_import_id_position" on "inventory_import_batch" ("import_id", "position") where deleted_at is null;`)
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "inventory_import_batch";`)
    this.addSql(`drop index if exists "IDX_inventory_import_unfinished";`)
    this.addSql(`alter table "inventory_import" drop column if exists "can_create_items", drop column if exists "claim_token", drop column if exists "claimed_until", drop column if exists "total";`)
    this.addSql(`update "inventory_import" set "status" = 'failed' where "status" = 'queued';`)
    this.addSql(`alter table "inventory_import" drop constraint if exists "inventory_import_status_check";`)
    this.addSql(`alter table "inventory_import" add constraint "inventory_import_status_check" check ("status" in ('processing', 'completed', 'failed'));`)
    this.addSql(`alter table "inventory_import" alter column "status" set default 'processing';`)
  }
}
