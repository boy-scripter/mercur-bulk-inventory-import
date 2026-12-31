import type { CreateInventoryItemInput, MedusaContainer } from "@medusajs/framework/types"
import { z } from "zod"
import type { NewStockItem } from "../workflows/save-stock"
import type { PlannedChange } from "./plan-import"
import { fetchByValues } from "./seller-stock"
import { getProductName } from "./template"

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
export async function buildNewItems(container: MedusaContainer, changes: readonly PlannedChange[]): Promise<readonly NewStockItem[]> {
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
