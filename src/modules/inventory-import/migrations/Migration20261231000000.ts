import { Migration } from "@medusajs/framework/mikro-orm/migrations"

export class Migration20261231000000 extends Migration {
  override async up(): Promise<void> {
    this.addSql(`create table if not exists "inventory_import" (
  "id" text not null,
  "seller_id" text not null,
  "created_by" text not null,
  "file_name" text not null,
  "file_hash" text not null,
  "mode" text check ("mode" in ('set', 'add')) not null,
  "location_id" text null,
  "location_name" text null,
  "status" text check ("status" in ('processing', 'completed', 'failed')) not null default 'processing',
  "saved" integer not null default 0,
  "unchanged" integer not null default 0,
  "skipped" integer not null default 0,
  "created_at" timestamptz not null default now(),
  "updated_at" timestamptz not null default now(),
  "deleted_at" timestamptz null,
  constraint "inventory_import_pkey" primary key ("id")
);`)
    this.addSql(`create index if not exists "IDX_inventory_import_deleted_at" on "inventory_import" ("deleted_at") where deleted_at is null;`)
    this.addSql(`create index if not exists "IDX_inventory_import_seller_id_created_at" on "inventory_import" ("seller_id", "created_at") where deleted_at is null;`)
    this.addSql(`create index if not exists "IDX_inventory_import_seller_id_file_hash" on "inventory_import" ("seller_id", "file_hash") where deleted_at is null;`)
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "inventory_import";`)
  }
}
