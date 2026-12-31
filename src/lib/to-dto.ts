import type { InferTypeOf } from "@medusajs/framework/types"
import type { InventoryImport } from "../modules/inventory-import/models/inventory-import"
import type { ImportDto } from "./api-types"

export const toImportDto = (record: InferTypeOf<typeof InventoryImport>): ImportDto => ({
  id: record.id,
  file_name: record.file_name,
  mode: record.mode,
  location_name: record.location_name,
  status: record.status,
  saved: record.saved,
  unchanged: record.unchanged,
  skipped: record.skipped,
  created_at: new Date(record.created_at).toISOString(),
})
