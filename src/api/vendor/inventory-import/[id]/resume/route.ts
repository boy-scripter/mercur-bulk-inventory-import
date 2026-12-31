import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { StartImportResponse } from "../../../../../lib/api-types"
import { resumeImport } from "../../../../../lib/import-file"
import { idSchema, parseInput } from "../../../../../lib/schemas"
import { getSellerId } from "../../../../../lib/seller-context"

const ACCEPTED = 202

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse<StartImportResponse>): Promise<void> {
  const { id } = parseInput(idSchema, req.params)
  res.status(ACCEPTED).json({ import: await resumeImport(req.scope, getSellerId(req), id) })
}
