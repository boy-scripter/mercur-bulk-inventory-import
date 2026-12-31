import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { SkippedRowsResponse } from "../../../../../lib/api-types"
import { getOwnImport } from "../../../../../lib/import-file"
import { listSkippedRows } from "../../../../../lib/import-store"
import { idSchema, parseInput } from "../../../../../lib/schemas"
import { getSellerId } from "../../../../../lib/seller-context"

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse<SkippedRowsResponse>): Promise<void> {
  const { id } = parseInput(idSchema, req.params)
  await getOwnImport(req.scope, getSellerId(req), id)
  res.json({ skipped: await listSkippedRows(req.scope, id) })
}
