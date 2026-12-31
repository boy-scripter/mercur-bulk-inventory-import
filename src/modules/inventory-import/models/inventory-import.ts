import { model } from "@medusajs/framework/utils"
import { IMPORT_MODES, IMPORT_STATUSES } from "../../../lib/api-types"

/** One uploaded file. Its rows are in `inventory_import_batch`. */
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
    /** The right of the member at the moment of the upload. The worker has no request to read it from. */
    can_create_items: model.boolean().default(false),
    status: model.enum([...IMPORT_STATUSES]).default("queued"),
    /** The worker that runs this import, and until when it is trusted to be alive. */
    claim_token: model.text().nullable(),
    claimed_until: model.dateTime().nullable(),
    total: model.number().default(0),
    saved: model.number().default(0),
    unchanged: model.number().default(0),
    skipped: model.number().default(0),
  })
  .indexes([
    { name: "IDX_inventory_import_seller_id_created_at", on: ["seller_id", "created_at"], where: "deleted_at IS NULL" },
    { name: "IDX_inventory_import_seller_id_file_hash", on: ["seller_id", "file_hash"], where: "deleted_at IS NULL" },
    // Holds unfinished imports only, so looking for them stays instant however long the history gets.
    { name: "IDX_inventory_import_unfinished", on: ["seller_id"], where: "status IN ('queued', 'processing') AND deleted_at IS NULL" },
  ])
