import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type { ApplyImportResponse, ImportListResponse } from "../../../lib/api-types"
import { INVENTORY_IMPORT_MODULE } from "../../../lib/constants"
import { applyImport } from "../../../lib/import-file"
import { applySchema, listSchema, parseInput } from "../../../lib/schemas"
import { getActor, getSellerId } from "../../../lib/seller-context"
import { toImportDto } from "../../../lib/to-dto"
import type InventoryImportModuleService from "../../../modules/inventory-import/service"

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse<ImportListResponse>): Promise<void> {
  const { limit, offset } = parseInput(listSchema, req.query)
  const imports = req.scope.resolve<InventoryImportModuleService>(INVENTORY_IMPORT_MODULE)
  const [rows, count] = await imports.listAndCountInventoryImports(
    { seller_id: getSellerId(req) },
    { take: limit, skip: offset, order: { created_at: "DESC" } }
  )
  res.json({ imports: rows.map(toImportDto), count, limit, offset })
}

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse<ApplyImportResponse>): Promise<void> {
  const input = parseInput(applySchema, req.body)
  res.json(await applyImport(req.scope, getActor(req), input))
}
