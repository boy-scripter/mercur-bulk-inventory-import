import { model } from "@medusajs/framework/utils"

/** A group of rows that is saved together. */
export const InventoryImportBatch = model
  .define("inventory_import_batch", {
    id: model.id({ prefix: "invimpb" }).primaryKey(),
    import_id: model.text(),
    position: model.number(),
    /** "saving" is written just before stock changes, so a stopped import shows where it was. */
    status: model.enum(["pending", "saving", "done"]).default("pending"),
    /** Rows that still have to be saved. */
    rows: model.json(),
    /** Stock before and after, written before the stock itself. */
    targets: model.json(),
    /** Rows that were not saved, with the reason. */
    skipped_rows: model.json(),
    saved: model.number().default(0),
    unchanged: model.number().default(0),
  })
  .indexes([
    { name: "IDX_inventory_import_batch_import_id_position", on: ["import_id", "position"], unique: true, where: "deleted_at IS NULL" },
  ])
