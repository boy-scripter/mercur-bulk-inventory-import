import type { InferTypeOf } from "@medusajs/framework/types"
import type { InventoryImport } from "../modules/inventory-import/models/inventory-import"
import type { ImportDto, ImportStatus } from "./api-types"

/** A worker normally starts at once. Until then a new import is not called stopped. */
const START_GRACE_MS = 10_000

export const isUnfinished = (status: ImportStatus): boolean => status === "queued" || status === "processing"

/** `isWorkerBusy`: a worker is running for this vendor, so a waiting import will get its turn. */
export function toImportDto(record: InferTypeOf<typeof InventoryImport>, isWorkerBusy: boolean): ImportDto {
  const isPastGrace = Date.now() - new Date(record.updated_at).getTime() > START_GRACE_MS
  return {
    id: record.id,
    file_name: record.file_name,
    mode: record.mode,
    location_name: record.location_name,
    status: record.status,
    is_stalled: isUnfinished(record.status) && !isWorkerBusy && isPastGrace,
    total: record.total,
    saved: record.saved,
    unchanged: record.unchanged,
    skipped: record.skipped,
    created_at: new Date(record.created_at).toISOString(),
  }
}
