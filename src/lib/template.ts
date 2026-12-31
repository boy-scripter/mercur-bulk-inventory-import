import { toCsv } from "./csv"
import type { SellerStock } from "./plan-import"
import type { OfferRow } from "./seller-stock"

const HEADER = ["sku", "location_id", "quantity", "product", "location_name", "current_stock", "reserved"]
const GENERIC_VARIANT_TITLES = new Set(["default title", "default variant"])

export function getProductName({ product_variant: variant }: Pick<OfferRow, "product_variant">): string {
  const product = variant?.product?.title ?? ""
  const option = variant?.title ?? ""
  const isRepeated = option === product || GENERIC_VARIANT_TITLES.has(option.toLowerCase())
  return [product, isRepeated ? "" : option].filter(Boolean).join(" - ")
}

/**
 * One row per SKU and location. The quantity stays empty: filled-in numbers would
 * double the stock when the file is imported in "add" mode.
 */
export function buildTemplate(offers: readonly OfferRow[], stock: SellerStock, locationId: string | null): string {
  const locations = [...stock.locations].filter(([id]) => locationId === null || id === locationId)
  const rows = offers.flatMap((offer) => {
    const item = stock.items.get(offer.sku)
    if (!item) return []
    return locations.map(([id, locationName]) => {
      const level = item.levels.get(id)
      const name = getProductName(offer)
      return [offer.sku, id, null, name, locationName, level?.stocked ?? 0, level?.reserved ?? 0]
    })
  })
  return toCsv(HEADER, rows)
}
