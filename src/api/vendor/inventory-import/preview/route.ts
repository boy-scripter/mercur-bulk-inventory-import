import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { PreviewResponse } from "../../../../lib/api-types"
import { previewImport } from "../../../../lib/import-file"
import { parseInput, previewSchema } from "../../../../lib/schemas"
import { getActor } from "../../../../lib/seller-context"

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse<PreviewResponse>): Promise<void> {
  const input = parseInput(previewSchema, req.body)
  res.json(await previewImport(req.scope, getActor(req), input))
}
