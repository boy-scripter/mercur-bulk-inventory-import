import { createHash } from "node:crypto"
import type { CreateInventoryItemInput, MedusaContainer } from "@medusajs/framework/types"
import { Modules, generateEntityId } from "@medusajs/framework/utils"
import { z } from "zod"
import type InventoryImportModuleService from "../modules/inventory-import/service"
import type {
  ApplyImportRequest,
  ApplyImportResponse,
  ImportChangeDto,
  ImportRequest,
  PreviewResponse,
} from "./api-types"
import { IMPORT_ID_PREFIX, INVENTORY_IMPORT_MODULE } from "./constants"
import { type NewStockItem, saveStockWorkflow } from "../workflows/save-stock"
import { conflict, invalidInput } from "./errors"
import { type ImportPlan, type PlanOptions, type PlannedChange, planImport } from "./plan-import"
import { type StockFile, StockFileError, readStockFile } from "./read-stock-file"
import { fetchByValues, fetchLocations, loadSellerStock } from "./seller-stock"
import { getProductName } from "./template"
import { toImportDto } from "./to-dto"

const LOCK_WAIT_SECONDS = 20
/** A second attempt is needed only when another import has just created the stock item of the same offer. */
const MAX_WRITE_ATTEMPTS = 3

export interface Actor {
  readonly sellerId: string
  readonly memberId: string
  /** Linking a new stock item changes the offer, so it needs the right to edit offers. */
  readonly canEditOffers: boolean
}

const getImports = (container: MedusaContainer): InventoryImportModuleService =>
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

async function makePlan(
  container: MedusaContainer,
  actor: Actor,
  file: StockFile,
  input: ImportRequest
): Promise<ImportPlan> {
  const stock = await loadSellerStock(container, actor.sellerId, file.rows.map((row) => row.sku))
  const options: PlanOptions = {
    mode: input.mode,
    location_id: input.location_id,
    can_create_items: actor.canEditOffers,
  }
  return planImport(file, options, stock)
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
  const file = readFile(input.content)
  await getChosenLocationName(container, actor.sellerId, input.location_id)
  const plan = await makePlan(container, actor, file, input)
  const [previous] = await getImports(container).listInventoryImports(
    {
      seller_id: actor.sellerId,
      file_hash: hashContent(input.content),
      mode: input.mode,
      location_id: input.location_id,
      status: ["completed", "processing"],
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

const variantRow = z.object({
  id: z.string(),
  sku: z.string(),
  seller: z.object({ handle: z.string() }),
  product_variant: z
    .object({
      title: z.string().nullish(),
      product: z.object({ title: z.string().nullish() }).nullish(),
      weight: z.coerce.number().nullish(),
      length: z.coerce.number().nullish(),
      height: z.coerce.number().nullish(),
      width: z.coerce.number().nullish(),
      origin_country: z.string().nullish(),
      hs_code: z.string().nullish(),
      mid_code: z.string().nullish(),
      material: z.string().nullish(),
    })
    .nullish(),
})
const VARIANT_FIELDS = ["title", "product.title", "weight", "length", "height", "width", "origin_country", "hs_code", "mid_code", "material"]

type VariantDetails = NonNullable<z.infer<typeof variantRow>["product_variant"]>

/** One offer is one unit of the variant, so the item gets the variant's measurements, as in Mercur's own offer form. */
const toMeasurements = (variant: VariantDetails | null | undefined): Partial<CreateInventoryItemInput> => ({
  weight: variant?.weight ?? null,
  length: variant?.length ?? null,
  height: variant?.height ?? null,
  width: variant?.width ?? null,
  origin_country: variant?.origin_country ?? null,
  hs_code: variant?.hs_code ?? null,
  mid_code: variant?.mid_code ?? null,
  material: variant?.material ?? null,
})

/** Describes the stock items to create, one per offer, with a level for every location in the file. */
async function buildNewItems(container: MedusaContainer, changes: readonly PlannedChange[]): Promise<readonly NewStockItem[]> {
  const levelsByOffer = new Map<string, { location_id: string; stocked_quantity: number }[]>()
  for (const change of changes) {
    if (!change.creates_item) continue
    const levels = levelsByOffer.get(change.offer_id) ?? []
    levels.push({ location_id: change.location_id, stocked_quantity: change.next })
    levelsByOffer.set(change.offer_id, levels)
  }
  const offers = await fetchByValues(container, {
    entity: "offer",
    fields: ["id", "sku", "seller.handle", ...VARIANT_FIELDS.map((field) => `product_variant.${field}`)],
    filters: {},
    field: "id",
    values: [...levelsByOffer.keys()],
    row: variantRow,
  })

  // Stock item SKUs are unique across the marketplace, so vendors of one product cannot share the plain SKU.
  const toItemSku = (offer: z.infer<typeof variantRow>): string => `${offer.sku}-${offer.seller.handle}`
  const taken = await fetchByValues(container, {
    entity: "inventory_item",
    fields: ["id", "sku"],
    filters: {},
    field: "sku",
    values: offers.map(toItemSku),
    row: z.object({ sku: z.string() }),
  })
  const takenSkus = new Set(taken.map(({ sku }) => sku))

  return offers.map((offer) => {
    const sku = toItemSku(offer)
    return {
      offer_id: offer.id,
      item: {
        ...toMeasurements(offer.product_variant),
        sku: takenSkus.has(sku) ? null : sku,
        title: getProductName(offer) || offer.sku,
        location_levels: levelsByOffer.get(offer.id) ?? [],
      },
    }
  })
}

const toLevels = (changes: readonly PlannedChange[], action: PlannedChange["action"]) =>
  changes.flatMap(({ inventory_item_id, location_id, next, ...change }) =>
    inventory_item_id !== null && change.action === action
      ? [{ inventory_item_id, location_id, stocked_quantity: next }]
      : []
  )

/** Stock items use the same key as Medusa. An offer without one is locked itself, so it cannot get two. */
const toLockKey = (change: PlannedChange): string => change.inventory_item_id ?? `inventory-import:${change.offer_id}`

/**
 * Plans the file again on fresh numbers and writes it while holding the locks that Medusa takes for
 * reservations, so an order placed at the same moment is neither lost nor oversold.
 * The workflow takes no locks itself, and undoes its own changes when it fails.
 */
async function writeStock(
  container: MedusaContainer,
  actor: Actor,
  file: StockFile,
  input: ImportRequest
): Promise<ImportPlan> {
  const locking = container.resolve(Modules.LOCKING)

  for (let attempt = 1; attempt <= MAX_WRITE_ATTEMPTS; attempt += 1) {
    const draft = await makePlan(container, actor, file, input)
    // Sorted, so two imports of the same items always queue in the same order.
    const keys = [...new Set(draft.changes.map(toLockKey))].sort()
    if (keys.length === 0) return draft

    const saved = await locking.execute(
      keys,
      async (): Promise<ImportPlan | null> => {
        const plan = await makePlan(container, actor, file, input)
        const lockedKeys = new Set(keys)
        const isCovered = plan.changes.every((change) => lockedKeys.has(toLockKey(change)))
        if (!isCovered) return null

        const create = toLevels(plan.changes, "create")
        const update = toLevels(plan.changes, "update")
        const newItems = await buildNewItems(container, plan.changes)
        if (create.length + update.length + newItems.length > 0) {
          await saveStockWorkflow(container).run({
            input: { seller_id: actor.sellerId, new_items: newItems, create, update },
          })
        }
        return plan
      },
      { timeout: LOCK_WAIT_SECONDS }
    )
    if (saved) return saved
  }
  throw conflict("Your offers changed while the file was being imported. Nothing was saved. Check the file again.")
}

/** Records the import first. Its id is the primary key, so a second request with the same id stops here. */
async function startImport(
  container: MedusaContainer,
  actor: Actor,
  input: ApplyImportRequest,
  locationName: string | null
): Promise<void> {
  const imports = getImports(container)
  const isKnown = async (): Promise<boolean> => (await imports.listInventoryImports({ id: input.import_id })).length > 0
  const alreadySent = () => conflict("This file was already submitted. See the import history for its result.")

  if (await isKnown()) throw alreadySent()
  try {
    await imports.createInventoryImports({
      id: input.import_id,
      seller_id: actor.sellerId,
      created_by: actor.memberId,
      file_name: input.file_name,
      file_hash: hashContent(input.content),
      mode: input.mode,
      location_id: input.location_id,
      location_name: locationName,
    })
  } catch (error) {
    // Two requests can both pass the check above. The database lets only one of them in.
    if (await isKnown()) throw alreadySent()
    throw error
  }
}

/** Saves every valid row of the file and reports the rest. */
export async function applyImport(
  container: MedusaContainer,
  actor: Actor,
  input: ApplyImportRequest
): Promise<ApplyImportResponse> {
  const file = readFile(input.content)
  const imports = getImports(container)
  const locationName = await getChosenLocationName(container, actor.sellerId, input.location_id)
  await startImport(container, actor, input, locationName)

  let plan: ImportPlan
  try {
    plan = await writeStock(container, actor, file, input)
  } catch (error) {
    await imports.updateInventoryImports({ id: input.import_id, status: "failed" })
    throw error
  }

  const unchanged = plan.changes.filter((change) => change.action === "unchanged").length
  const record = await imports.updateInventoryImports({
    id: input.import_id,
    status: "completed",
    saved: plan.changes.length - unchanged,
    unchanged,
    skipped: plan.skipped.length,
  })
  return { import: toImportDto(record), skipped: plan.skipped }
}
