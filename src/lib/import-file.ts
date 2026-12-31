import { createHash } from "node:crypto"
import type { MedusaContainer } from "@medusajs/framework/types"
import { MedusaError, generateEntityId } from "@medusajs/framework/utils"
import type InventoryImportModuleService from "../modules/inventory-import/service"
import type { ApplyImportRequest, ImportChangeDto, ImportDto, ImportRequest, PreviewResponse } from "./api-types"
import { IMPORT_ID_PREFIX, INVENTORY_IMPORT_MODULE } from "./constants"
import { conflict, invalidInput } from "./errors"
import { createImport, isWorkerBusy } from "./import-store"
import { type ImportPlan, type PlannedChange, planImport } from "./plan-import"
import { type StockFile, StockFileError, readStockFile } from "./read-stock-file"
import { requestRun } from "./request-run"
import { fetchLocations, loadSellerStock } from "./seller-stock"
import { isUnfinished, toImportDto } from "./to-dto"

export interface Actor {
  readonly sellerId: string
  readonly memberId: string
  /** Linking a new stock item changes the offer, so it needs the right to edit offers. */
  readonly canEditOffers: boolean
}

export const getImports = (container: MedusaContainer): InventoryImportModuleService =>
  container.resolve<InventoryImportModuleService>(INVENTORY_IMPORT_MODULE)

const hashContent = (content: string): string => createHash("sha256").update(content).digest("hex")

function readFile(content: string): StockFile {
  try {
    return readStockFile(content)
  } catch (error) {
    if (error instanceof StockFileError) throw invalidInput(error.message)
    throw error
  }
}

async function makePlan(container: MedusaContainer, actor: Actor, input: ImportRequest): Promise<ImportPlan> {
  const file = readFile(input.content)
  const stock = await loadSellerStock(container, actor.sellerId, file.rows.map((row) => row.sku))
  return planImport(
    file,
    { mode: input.mode, location_id: input.location_id, can_create_items: actor.canEditOffers },
    stock
  )
}

/** The name of the chosen location, or null when none was chosen. Refuses a location of another vendor. */
async function getChosenLocationName(
  container: MedusaContainer,
  sellerId: string,
  locationId: string | null
): Promise<string | null> {
  if (locationId === null) return null
  const name = (await fetchLocations(container, sellerId)).get(locationId)
  if (name === undefined) throw invalidInput("The chosen location was not found in your locations")
  return name
}

function toChangeDto(change: PlannedChange): ImportChangeDto {
  const { offer_id: _offer, inventory_item_id: _item, location_id: _location, ...dto } = change
  return dto
}

/** Checks a file without changing anything. */
export async function previewImport(
  container: MedusaContainer,
  actor: Actor,
  input: ImportRequest
): Promise<PreviewResponse> {
  await getChosenLocationName(container, actor.sellerId, input.location_id)
  const plan = await makePlan(container, actor, input)
  const [previous] = await getImports(container).listInventoryImports(
    {
      seller_id: actor.sellerId,
      file_hash: hashContent(input.content),
      mode: input.mode,
      location_id: input.location_id,
      status: ["queued", "processing", "completed"],
    },
    { take: 1, order: { created_at: "DESC" } }
  )
  return {
    import_id: generateEntityId(undefined, IMPORT_ID_PREFIX),
    changes: plan.changes.map(toChangeDto),
    skipped: plan.skipped,
    last_imported_at: previous?.created_at.toISOString() ?? null,
  }
}

/** One import of this vendor. An import of another vendor is "not found" as well. */
export async function getOwnImport(container: MedusaContainer, sellerId: string, id: string) {
  const [record] = await getImports(container).listInventoryImports({ id, seller_id: sellerId })
  if (!record) throw new MedusaError(MedusaError.Types.NOT_FOUND, "The import was not found")
  return record
}

/**
 * Puts the file in the queue. The whole file is planned once here, because a repeated row can only be seen
 * by looking at all rows. The worker plans each batch again on the stock of that moment.
 */
export async function startImport(container: MedusaContainer, actor: Actor, input: ApplyImportRequest): Promise<ImportDto> {
  const { sellerId } = actor
  const locationName = await getChosenLocationName(container, sellerId, input.location_id)
  const plan = await makePlan(container, actor, input)
  const isCreated = await createImport(
    container,
    {
      id: input.import_id,
      seller_id: sellerId,
      created_by: actor.memberId,
      file_name: input.file_name,
      file_hash: hashContent(input.content),
      mode: input.mode,
      location_id: input.location_id,
      location_name: locationName,
      can_create_items: actor.canEditOffers,
    },
    plan.changes.map(({ line, sku, location_id, quantity }) => ({ line, sku, location_id, quantity })),
    plan.skipped
  )
  if (!isCreated) throw conflict("This file was already submitted. See the import history for its result.")

  await requestRun(container, sellerId)
  return toImportDto(await getOwnImport(container, sellerId, input.import_id), true)
}

/** Starts a stopped import again. It continues with the first row that is not saved. */
export async function resumeImport(container: MedusaContainer, sellerId: string, id: string): Promise<ImportDto> {
  const record = await getOwnImport(container, sellerId, id)
  if (!isUnfinished(record.status)) throw conflict("This import is already finished")
  if (await isWorkerBusy(container, sellerId)) throw conflict("An import is still running. Wait until it is finished")
  await requestRun(container, sellerId)
  return toImportDto(record, true)
}
