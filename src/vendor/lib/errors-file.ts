import type { SkippedRowDto } from "../../lib/api-types"
import { toCsv } from "../../lib/csv"
import { downloadCsv } from "./browser"

// The first three columns match the template, so a corrected file can be uploaded as it is.
const HEADER = ["sku", "location_id", "quantity", "reason", "line"]

export const downloadErrorsFile = (rows: readonly SkippedRowDto[]): void =>
  downloadCsv(
    "skipped-rows.csv",
    toCsv(HEADER, rows.map((row) => [row.sku, row.location_id, row.quantity, row.reason, row.line]))
  )
