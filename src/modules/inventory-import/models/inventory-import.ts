import { model } from "@medusajs/framework/utils"
import { IMPORT_MODES } from "../../../lib/api-types"

/** One uploaded file. The rows themselves are not kept. */
export const InventoryImport = model
  .define("inventory_import", {
    id: model.id({ prefix: "invimp" }).primaryKey(),
    seller_id: model.text(),
    /** The member who uploaded the file. */
    created_by: model.text(),
    file_name: model.text(),
    file_hash: model.text(),
    mode: model.enum([...IMPORT_MODES]),
    /** The location the vendor chose. Null when each row named its own. */
    location_id: model.text().nullable(),
    /** Kept as text, so the history stays readable after a location is renamed or deleted. */
    location_name: model.text().nullable(),
    /** Stays "processing" only when the server stopped in the middle of an import. */
    status: model.enum(["processing", "completed", "failed"]).default("processing"),
    saved: model.number().default(0),
    unchanged: model.number().default(0),
    skipped: model.number().default(0),
  })
  .indexes([
    { name: "IDX_inventory_import_seller_id_created_at", on: ["seller_id", "created_at"], where: "deleted_at IS NULL" },
    { name: "IDX_inventory_import_seller_id_file_hash", on: ["seller_id", "file_hash"], where: "deleted_at IS NULL" },
  ])
