import { randomUUID } from "node:crypto"
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { saveStockWorkflow } from "../workflows/save-stock"
import type { SkippedRowDto } from "./api-types"
import { CLAIM_SECONDS } from "./constants"
import {
  ClaimLostError,
  type ClaimedImport,
  type ImportBatch,
  NOT_SAVED_REASON,
  claimNextImport,
  finishImport,
  getBatch,
  getNextBatch,
  releaseClaim,
  renewClaim,
  saveBatch,
} from "./import-store"
import { buildNewItems } from "./new-items"
import { type ImportPlan, type PlannedChange, planImport } from "./plan-import"
import type { StockRow } from "./read-stock-file"
import { loadSellerStock } from "./seller-stock"
import { settleTargets } from "./settle-targets"

const LOCK_WAIT_SECONDS = 20
/** More than one, because a lock can time out or another import can have just created the same stock item. */
const MAX_BATCH_ATTEMPTS = 3
const RENEWALS_PER_CLAIM = 3
const UNCLEAR_REASON = "Please check the stock of this SKU: the import was interrupted while saving it"

const toSkippedRow = (row: StockRow, reason: string): SkippedRowDto => ({ ...row, quantity: String(row.quantity), reason })

/** Stock items use the same key as Medusa. An offer without one is locked itself, so it cannot get two. */
const toLockKey = (change: PlannedChange): string => change.inventory_item_id ?? `inventory-import:${change.offer_id}`

/** Sorted, so two imports of the same items always queue in the same order. */
const toSortedKeys = (keys: readonly string[]): string[] => [...new Set(keys)].sort()

const toLevels = (changes: readonly PlannedChange[], action: PlannedChange["action"]) =>
  changes.flatMap(({ inventory_item_id, location_id, next, ...change }) =>
    inventory_item_id !== null && change.action === action
      ? [{ inventory_item_id, location_id, stocked_quantity: next }]
      : []
  )

async function planBatch(container: MedusaContainer, claim: ClaimedImport, rows: readonly StockRow[]): Promise<ImportPlan> {
  const stock = await loadSellerStock(container, claim.seller_id, rows.map((row) => row.sku))
  // Every row got its location when the import was created.
  const options = { mode: claim.mode, location_id: null, can_create_items: claim.can_create_items }
  return planImport({ rows, skipped: [] }, options, stock)
}

/**
 * Plans the rows again on fresh numbers and writes them while holding the locks that Medusa takes for
 * reservations, so an order placed at the same moment is neither lost nor oversold.
 * The workflow takes no locks itself, and undoes its own changes when it fails.
 */
async function writeBatch(container: MedusaContainer, claim: ClaimedImport, batch: ImportBatch): Promise<ImportBatch> {
  const draft = await planBatch(container, claim, batch.rows)
  const keys = toSortedKeys(draft.changes.map(toLockKey))
  const lockedKeys = new Set(keys)

  const write = async (): Promise<ImportBatch> => {
    const plan = await planBatch(container, claim, batch.rows)
    // An offer got its stock item after the locks were chosen. Tried again with the right locks.
    if (!plan.changes.every((change) => lockedKeys.has(toLockKey(change)))) return batch

    const writes = plan.changes.filter((change) => change.action !== "unchanged")
    const writtenLines = new Set(writes.map(({ line }) => line))
    const saving = await saveBatch(container, claim, {
      ...batch,
      status: "saving",
      rows: batch.rows.filter(({ line }) => writtenLines.has(line)),
      targets: writes.map((change) => ({
        line: change.line,
        sku: change.sku,
        location_id: change.location_id,
        lock_key: toLockKey(change),
        before: change.current,
        after: change.next,
      })),
      unchanged: batch.unchanged + plan.changes.length - writes.length,
      skipped_rows: [...batch.skipped_rows, ...plan.skipped],
    })
    if (writes.length > 0) {
      await saveStockWorkflow(container).run({
        input: {
          seller_id: claim.seller_id,
          new_items: await buildNewItems(container, writes),
          create: toLevels(writes, "create"),
          update: toLevels(writes, "update"),
        },
      })
    }
    return await saveBatch(container, claim, {
      ...saving,
      status: "done",
      rows: [],
      targets: [],
      saved: saving.saved + writes.length,
    })
  }
  if (keys.length === 0) return await write()
  return await container.resolve(Modules.LOCKING).execute(keys, write, { timeout: LOCK_WAIT_SECONDS })
}

/** Sorts out a batch that stopped while saving. Only rows that surely did not reach the database are tried again. */
async function settleBatch(container: MedusaContainer, claim: ClaimedImport, batch: ImportBatch): Promise<ImportBatch> {
  if (batch.status !== "saving") return batch

  const settle = async (): Promise<ImportBatch> => {
    const stock = await loadSellerStock(container, claim.seller_id, batch.targets.map(({ sku }) => sku))
    const { saved, notSaved, unclear } = settleTargets(batch.targets, stock)
    const linesOf = (targets: readonly { readonly line: number }[]) => new Set(targets.map(({ line }) => line))
    const [retryLines, unclearLines] = [linesOf(notSaved), linesOf(unclear)]
    return await saveBatch(container, claim, {
      ...batch,
      status: retryLines.size > 0 ? "pending" : "done",
      rows: batch.rows.filter(({ line }) => retryLines.has(line)),
      targets: [],
      saved: batch.saved + saved.length,
      skipped_rows: [
        ...batch.skipped_rows,
        ...batch.rows.filter(({ line }) => unclearLines.has(line)).map((row) => toSkippedRow(row, UNCLEAR_REASON)),
      ],
    })
  }
  const keys = toSortedKeys(batch.targets.map(({ lock_key }) => lock_key))
  if (keys.length === 0) return await settle()
  return await container.resolve(Modules.LOCKING).execute(keys, settle, { timeout: LOCK_WAIT_SECONDS })
}

/** Finishes one batch. Rows that keep failing are reported, so they cannot hold up the rest of the file. */
async function runBatch(container: MedusaContainer, claim: ClaimedImport, found: ImportBatch): Promise<void> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  let batch = await settleBatch(container, claim, found)

  for (let attempt = 1; attempt <= MAX_BATCH_ATTEMPTS && batch.status !== "done"; attempt += 1) {
    try {
      batch = await writeBatch(container, claim, batch)
    } catch (error) {
      if (error instanceof ClaimLostError) throw error
      logger.error(`Stock import ${claim.id}: attempt ${attempt} of batch ${batch.id} failed`, error instanceof Error ? error : undefined)
      batch = await settleBatch(container, claim, await getBatch(container, batch.id))
    }
  }
  if (batch.status === "done") return

  await saveBatch(container, claim, {
    ...batch,
    status: "done",
    rows: [],
    skipped_rows: [...batch.skipped_rows, ...batch.rows.map((row) => toSkippedRow(row, NOT_SAVED_REASON))],
  })
}

async function runImport(container: MedusaContainer, claim: ClaimedImport): Promise<void> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  // A slow batch must not look like a stopped worker. Runs only while this import does.
  const heartbeat = setInterval(() => {
    renewClaim(container, claim).catch((error: unknown) =>
      logger.warn(`Stock import ${claim.id}: claim not renewed: ${error instanceof Error ? error.message : "unknown error"}`)
    )
  }, (CLAIM_SECONDS * 1000) / RENEWALS_PER_CLAIM)

  try {
    for (let batch = await getNextBatch(container, claim.id); batch; batch = await getNextBatch(container, claim.id)) {
      await runBatch(container, claim, batch)
    }
    await finishImport(container, claim)
  } finally {
    clearInterval(heartbeat)
  }
}

/** Runs a vendor's imports one after another, then stops. */
export async function runImports(container: MedusaContainer, sellerId: string): Promise<void> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const token = randomUUID()

  for (let claim = await claimNextImport(container, sellerId, token); claim; claim = await claimNextImport(container, sellerId, token)) {
    try {
      await runImport(container, claim)
    } catch (error) {
      if (error instanceof ClaimLostError) return
      // For example the database went away. Saved batches stay, and the vendor or the next start continues from here.
      logger.error(`Stock import ${claim.id} stopped`, error instanceof Error ? error : undefined)
      await releaseClaim(container, claim)
      return
    }
  }
}
