import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, generateEntityId } from "@medusajs/framework/utils"
import { z } from "zod"
import { IMPORT_MODES, type ImportMode, type SkippedRowDto } from "./api-types"
import { BATCH_SIZE, CLAIM_SECONDS } from "./constants"
import type { StockRow } from "./read-stock-file"
import type { BatchTarget } from "./settle-targets"

const UNIQUE_VIOLATION = "23505"
export const NOT_SAVED_REASON = "Could not be saved because of an error. Import this row again"

interface NewImport {
  readonly id: string
  readonly seller_id: string
  readonly created_by: string
  readonly file_name: string
  readonly file_hash: string
  readonly mode: ImportMode
  readonly location_id: string | null
  readonly location_name: string | null
  readonly can_create_items: boolean
}

const claimRow = z.object({
  id: z.string(),
  seller_id: z.string(),
  mode: z.enum(IMPORT_MODES),
  can_create_items: z.boolean(),
  claim_token: z.string(),
})
/** An import that this worker, and no other, may run. */
export type ClaimedImport = z.infer<typeof claimRow>

export interface ImportBatch {
  readonly id: string
  readonly status: "pending" | "saving" | "done"
  readonly rows: readonly StockRow[]
  readonly targets: readonly BatchTarget[]
  readonly skipped_rows: readonly SkippedRowDto[]
  readonly saved: number
  readonly unchanged: number
}

const stockRow = z.object({ line: z.number(), sku: z.string(), location_id: z.string(), quantity: z.number() })
const skippedRow = z.object({
  line: z.number(),
  sku: z.string(),
  location_id: z.string(),
  quantity: z.string(),
  reason: z.string(),
})
const batchRow: z.ZodType<ImportBatch> = z.object({
  id: z.string(),
  status: z.enum(["pending", "saving", "done"]),
  rows: z.array(stockRow),
  targets: z.array(
    z.object({
      line: z.number(),
      sku: z.string(),
      location_id: z.string(),
      lock_key: z.string(),
      before: z.number().nullable(),
      after: z.number(),
    })
  ),
  skipped_rows: z.array(skippedRow),
  saved: z.number(),
  unchanged: z.number(),
})

/** Another worker took over, for example because this one was frozen for too long. */
export class ClaimLostError extends Error {
  override readonly name = "ClaimLostError"
}

const getDb = (container: MedusaContainer) => container.resolve(ContainerRegistrationKeys.PG_CONNECTION)

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === UNIQUE_VIOLATION

function chunk<T>(items: readonly T[], size: number): readonly (readonly T[])[] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size))
}

/**
 * Stores the import and all its rows, or nothing. Returns false when the id was used before:
 * it is the primary key, so one check can start only one import.
 */
export async function createImport(
  container: MedusaContainer,
  record: NewImport,
  rows: readonly StockRow[],
  skipped: readonly SkippedRowDto[]
): Promise<boolean> {
  const toBatch = (position: number, batchRows: readonly StockRow[], skippedRows: readonly SkippedRowDto[]) => ({
    id: generateEntityId(undefined, "invimpb"),
    import_id: record.id,
    position,
    status: batchRows.length > 0 ? "pending" : "done",
    rows: JSON.stringify(batchRows),
    targets: "[]",
    skipped_rows: JSON.stringify(skippedRows),
  })
  // The first batch only holds the rows that are already known to be wrong.
  const batches = [toBatch(0, [], skipped), ...chunk(rows, BATCH_SIZE).map((part, index) => toBatch(index + 1, part, []))]
  try {
    await getDb(container).transaction(async (trx) => {
      await trx("inventory_import").insert({
        ...record,
        status: "queued",
        total: rows.length + skipped.length,
        skipped: skipped.length,
      })
      await trx.batchInsert("inventory_import_batch", batches, 100)
    })
    return true
  } catch (error) {
    if (isUniqueViolation(error)) return false
    throw error
  }
}

/**
 * Takes the vendor's next import: an interrupted one first, then the oldest in the queue.
 * Returns null when there is none, or when another worker is busy with it.
 */
export async function claimNextImport(
  container: MedusaContainer,
  sellerId: string,
  token: string
): Promise<ClaimedImport | null> {
  const { rows } = await getDb(container).raw(
    `update inventory_import
     set status = 'processing', claim_token = ?, claimed_until = now() + make_interval(secs => ?), updated_at = now()
     where id = (
       select id from inventory_import
       where seller_id = ? and status in ('queued', 'processing') and deleted_at is null
       order by status = 'processing' desc, created_at, id
       limit 1
     )
     and status in ('queued', 'processing')
     and (claimed_until is null or claimed_until < now())
     returning id, seller_id, mode, can_create_items, claim_token`,
    [token, CLAIM_SECONDS, sellerId]
  )
  return z.array(claimRow).parse(rows)[0] ?? null
}

export async function renewClaim(container: MedusaContainer, claim: ClaimedImport): Promise<void> {
  await getDb(container).raw(
    `update inventory_import set claimed_until = now() + make_interval(secs => ?)
     where id = ? and claim_token = ? and status = 'processing'`,
    [CLAIM_SECONDS, claim.id, claim.claim_token]
  )
}

/** Lets the import be continued at once, instead of after the claim runs out. */
export async function releaseClaim(container: MedusaContainer, claim: ClaimedImport): Promise<void> {
  await getDb(container).raw(
    `update inventory_import set claimed_until = null, claim_token = null where id = ? and claim_token = ?`,
    [claim.id, claim.claim_token]
  )
}

const BATCH_COLUMNS = ["id", "status", "rows", "targets", "skipped_rows", "saved", "unchanged"]

export async function getNextBatch(container: MedusaContainer, importId: string): Promise<ImportBatch | null> {
  const row = await getDb(container)("inventory_import_batch")
    .select(BATCH_COLUMNS)
    .where({ import_id: importId })
    .whereNot({ status: "done" })
    .orderBy("position")
    .first()
  return row ? batchRow.parse(row) : null
}

export async function getBatch(container: MedusaContainer, batchId: string): Promise<ImportBatch> {
  return batchRow.parse(await getDb(container)("inventory_import_batch").select(BATCH_COLUMNS).where({ id: batchId }).first())
}

/** Writes the state of a batch and the totals of its import. Refused when this worker lost its claim. */
export async function saveBatch(container: MedusaContainer, claim: ClaimedImport, batch: ImportBatch): Promise<ImportBatch> {
  await getDb(container).transaction(async (trx) => {
    // Locks the import row, so a claim cannot change hands between this check and the write.
    const { rows } = await trx.raw(
      `update inventory_import set claimed_until = now() + make_interval(secs => ?), updated_at = now()
       where id = ? and claim_token = ? and status = 'processing' returning id`,
      [CLAIM_SECONDS, claim.id, claim.claim_token]
    )
    if (rows.length === 0) throw new ClaimLostError(`Import ${claim.id} is run by another worker`)

    await trx("inventory_import_batch")
      .where({ id: batch.id })
      .update({
        status: batch.status,
        rows: JSON.stringify(batch.rows),
        targets: JSON.stringify(batch.targets),
        skipped_rows: JSON.stringify(batch.skipped_rows),
        saved: batch.saved,
        unchanged: batch.unchanged,
        updated_at: trx.fn.now(),
      })
    await trx.raw(
      `update inventory_import i set saved = t.saved, unchanged = t.unchanged, skipped = t.skipped
       from (
         select sum(saved)::int saved, sum(unchanged)::int unchanged, sum(jsonb_array_length(skipped_rows))::int skipped
         from inventory_import_batch where import_id = ?
       ) t
       where i.id = ?`,
      [claim.id, claim.id]
    )
  })
  return batch
}

/** "failed" means that errors kept every row from being saved. Otherwise the skipped rows tell what is missing. */
export async function finishImport(container: MedusaContainer, claim: ClaimedImport): Promise<void> {
  await getDb(container).raw(
    `update inventory_import i
     set status = case
           when i.saved + i.unchanged = 0 and exists (
             select 1 from inventory_import_batch b where b.import_id = i.id and b.skipped_rows @> ?::jsonb
           ) then 'failed' else 'completed' end,
         claim_token = null, claimed_until = null, updated_at = now()
     where i.id = ? and i.claim_token = ?`,
    [JSON.stringify([{ reason: NOT_SAVED_REASON }]), claim.id, claim.claim_token]
  )
}

/** True while a worker is busy for this vendor. Later imports of the vendor wait for it. */
export async function isWorkerBusy(container: MedusaContainer, sellerId: string): Promise<boolean> {
  const row = await getDb(container)("inventory_import")
    .select("id")
    .where({ seller_id: sellerId, status: "processing" })
    .whereRaw("claimed_until > now()")
    .first()
  return row !== undefined
}

const unfinishedRow = z.object({ seller_id: z.string(), wait_seconds: z.coerce.number() })

/** Vendors with unfinished imports, and how long the claim of a stopped worker still holds. */
export async function listUnfinishedSellers(container: MedusaContainer): Promise<readonly z.infer<typeof unfinishedRow>[]> {
  const { rows } = await getDb(container).raw(
    `select seller_id, greatest(0, coalesce(max(extract(epoch from claimed_until - now())), 0)) wait_seconds
     from inventory_import
     where status in ('queued', 'processing') and deleted_at is null
     group by seller_id`
  )
  return z.array(unfinishedRow).parse(rows)
}

export async function listSkippedRows(container: MedusaContainer, importId: string): Promise<readonly SkippedRowDto[]> {
  const batches = await getDb(container)("inventory_import_batch").select("skipped_rows").where({ import_id: importId })
  return z
    .array(z.object({ skipped_rows: z.array(skippedRow) }))
    .parse(batches)
    .flatMap((batch) => batch.skipped_rows)
    .sort((first, second) => first.line - second.line)
}
