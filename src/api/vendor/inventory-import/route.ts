import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { ImportListResponse, StartImportResponse } from "../../../lib/api-types"
import { getImports, startImport } from "../../../lib/import-file"
import { isWorkerBusy } from "../../../lib/import-store"
import { applySchema, listSchema, parseInput } from "../../../lib/schemas"
import { getActor, getSellerId } from "../../../lib/seller-context"
import { isUnfinished, toImportDto } from "../../../lib/to-dto"

const ACCEPTED = 202

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse<ImportListResponse>): Promise<void> {
  const { limit, offset } = parseInput(listSchema, req.query)
  const sellerId = getSellerId(req)
  const [rows, count] = await getImports(req.scope).listAndCountInventoryImports(
    { seller_id: sellerId },
    { take: limit, skip: offset, order: { created_at: "DESC" } }
  )
  const isBusy = rows.some(({ status }) => isUnfinished(status)) && (await isWorkerBusy(req.scope, sellerId))
  res.json({ imports: rows.map((row) => toImportDto(row, isBusy)), count, limit, offset })
}

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse<StartImportResponse>): Promise<void> {
  const input = parseInput(applySchema, req.body)
  res.status(ACCEPTED).json({ import: await startImport(req.scope, getActor(req), input) })
}
