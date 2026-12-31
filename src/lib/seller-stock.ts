import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { z } from "zod"
import type { SellerStock, StockItem, StockLevel } from "./plan-import"

const PAGE_SIZE = 500
const ID_CHUNK_SIZE = 200

interface FetchInput<T> {
  readonly entity: string
  readonly fields: readonly string[]
  readonly filters: Record<string, unknown>
  /** Checks the rows, so a change in Mercur's data model fails loudly instead of writing a wrong quantity. */
  readonly row: z.ZodType<T>
}

const offerRow = z.object({
  id: z.string(),
  sku: z.string(),
  manage_inventory: z.boolean(),
  inventory_item_link: z
    .array(z.object({ inventory_item_id: z.string(), required_quantity: z.coerce.number() }))
    .nullish()
    .transform((links) => links ?? []),
  product_variant: z
    .object({ title: z.string().nullish(), product: z.object({ title: z.string().nullish() }).nullish() })
    .nullish(),
})
export type OfferRow = z.infer<typeof offerRow>

const levelRow = z.object({
  inventory_item_id: z.string(),
  location_id: z.string(),
  stocked_quantity: z.coerce.number(),
  reserved_quantity: z.coerce.number(),
})

const OFFER_STOCK_FIELDS = [
  "id",
  "sku",
  "manage_inventory",
  "inventory_item_link.inventory_item_id",
  "inventory_item_link.required_quantity",
] as const
const OFFER_TITLE_FIELDS = ["product_variant.title", "product_variant.product.title"] as const

/** Reads every matching row, page by page. */
async function fetchAll<T>(container: MedusaContainer, input: FetchInput<T>): Promise<readonly T[]> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const rows: T[] = []
  for (let skip = 0; ; skip += PAGE_SIZE) {
    const { data } = await query.graph({
      entity: input.entity,
      fields: [...input.fields],
      filters: input.filters,
      pagination: { skip, take: PAGE_SIZE, order: { id: "ASC" } },
    })
    rows.push(...z.array(input.row).parse(data))
    if (data.length < PAGE_SIZE) return rows
  }
}

/** Same as `fetchAll` for a list of values that may be too long for one SQL statement. */
export async function fetchByValues<T>(
  container: MedusaContainer,
  input: FetchInput<T> & { readonly field: string; readonly values: readonly string[] }
): Promise<readonly T[]> {
  const values = [...new Set(input.values)]
  const rows: T[] = []
  for (let start = 0; start < values.length; start += ID_CHUNK_SIZE) {
    const filters = { ...input.filters, [input.field]: values.slice(start, start + ID_CHUNK_SIZE) }
    rows.push(...(await fetchAll(container, { ...input, filters })))
  }
  return rows
}

/** The vendor's stock locations: names by id. */
export async function fetchLocations(container: MedusaContainer, sellerId: string): Promise<ReadonlyMap<string, string>> {
  const links = await fetchAll(container, {
    entity: "stock_location_seller",
    fields: ["id", "stock_location_id"],
    filters: { seller_id: sellerId },
    row: z.object({ stock_location_id: z.string() }),
  })
  const locations = await fetchByValues(container, {
    entity: "stock_location",
    fields: ["id", "name"],
    filters: {},
    field: "id",
    values: links.map((link) => link.stock_location_id),
    row: z.object({ id: z.string(), name: z.string() }),
  })
  return new Map(locations.map(({ id, name }) => [id, name]))
}

/** The one stock item behind an offer, or null when a SKU does not map to exactly one unit of one item. */
function getSingleItemId(offer: OfferRow): string | null {
  const [link, ...others] = offer.inventory_item_link
  const isSingleUnit = link !== undefined && others.length === 0 && link.required_quantity === 1
  return isSingleUnit ? link.inventory_item_id : null
}

async function fetchLevels(
  container: MedusaContainer,
  itemIds: readonly string[]
): Promise<ReadonlyMap<string, ReadonlyMap<string, StockLevel>>> {
  const rows = await fetchByValues(container, {
    entity: "inventory_level",
    fields: ["id", "inventory_item_id", "location_id", "stocked_quantity", "reserved_quantity"],
    filters: {},
    field: "inventory_item_id",
    values: itemIds,
    row: levelRow,
  })
  const levels = new Map<string, Map<string, StockLevel>>()
  for (const row of rows) {
    const byLocation = levels.get(row.inventory_item_id) ?? new Map<string, StockLevel>()
    byLocation.set(row.location_id, { stocked: row.stocked_quantity, reserved: row.reserved_quantity })
    levels.set(row.inventory_item_id, byLocation)
  }
  return levels
}

async function buildStock(container: MedusaContainer, sellerId: string, offers: readonly OfferRow[]): Promise<SellerStock> {
  // Links are read as they are, so an offer with a link to a deleted item is not given a second one.
  const itemIds = offers.flatMap((offer) => getSingleItemId(offer) ?? [])
  const [locations, ownedLinks, levels] = await Promise.all([
    fetchLocations(container, sellerId),
    fetchByValues(container, {
      entity: "inventory_item_seller",
      fields: ["id", "inventory_item_id"],
      filters: { seller_id: sellerId },
      field: "inventory_item_id",
      values: itemIds,
      row: z.object({ inventory_item_id: z.string() }),
    }),
    fetchLevels(container, itemIds),
  ])
  const ownedIds = new Set(ownedLinks.map((link) => link.inventory_item_id))

  const items = new Map<string, StockItem | null>()
  for (const offer of offers) {
    const base = { offer_id: offer.id, is_tracked: offer.manage_inventory }
    if (offer.inventory_item_link.length === 0) {
      items.set(offer.sku, { ...base, inventory_item_id: null, levels: new Map() })
      continue
    }
    const itemId = getSingleItemId(offer)
    // An offer can point at a stock item of someone else. Its stock is not this vendor's to change.
    const isSettable = itemId !== null && ownedIds.has(itemId)
    items.set(
      offer.sku,
      isSettable
        ? { ...base, inventory_item_id: itemId, levels: levels.get(itemId) ?? new Map() }
        : null
    )
  }
  return { items, locations }
}

/** Current stock of the given SKUs, limited to what this vendor owns. */
export async function loadSellerStock(
  container: MedusaContainer,
  sellerId: string,
  skus: readonly string[]
): Promise<SellerStock> {
  const offers = await fetchByValues(container, {
    entity: "offer",
    fields: OFFER_STOCK_FIELDS,
    filters: { seller_id: sellerId },
    field: "sku",
    values: skus,
    row: offerRow,
  })
  return await buildStock(container, sellerId, offers)
}

/** Every offer of the vendor with its stock, for the template. */
export async function loadSellerCatalog(
  container: MedusaContainer,
  sellerId: string
): Promise<{ readonly offers: readonly OfferRow[]; readonly stock: SellerStock }> {
  const offers = await fetchAll(container, {
    entity: "offer",
    fields: [...OFFER_STOCK_FIELDS, ...OFFER_TITLE_FIELDS],
    filters: { seller_id: sellerId },
    row: offerRow,
  })
  return { offers, stock: await buildStock(container, sellerId, offers) }
}
