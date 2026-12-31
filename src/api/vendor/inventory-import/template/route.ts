import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { TemplateResponse } from "../../../../lib/api-types"
import { parseInput, templateSchema } from "../../../../lib/schemas"
import { getSellerId } from "../../../../lib/seller-context"
import { loadSellerCatalog } from "../../../../lib/seller-stock"
import { buildTemplate } from "../../../../lib/template"

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse<TemplateResponse>): Promise<void> {
  const { location_id: locationId } = parseInput(templateSchema, req.query)
  const { offers, stock } = await loadSellerCatalog(req.scope, getSellerId(req))
  const today = new Date().toISOString().slice(0, "YYYY-MM-DD".length)
  res.json({ filename: `stock-template-${today}.csv`, csv: buildTemplate(offers, stock, locationId ?? null) })
}
