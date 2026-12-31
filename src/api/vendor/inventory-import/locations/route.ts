import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { LocationsResponse } from "../../../../lib/api-types"
import { getSellerId } from "../../../../lib/seller-context"
import { fetchLocations } from "../../../../lib/seller-stock"

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse<LocationsResponse>): Promise<void> {
  const locations = await fetchLocations(req.scope, getSellerId(req))
  res.json({
    locations: [...locations].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
  })
}
