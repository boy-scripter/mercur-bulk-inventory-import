import type { SkippedRowDto } from "./api-types"
import { MAX_FILLED_ROWS, MAX_QUANTITY } from "./constants"
import { CsvSyntaxError, parseCsv } from "./csv"

const REQUIRED_COLUMNS = ["sku", "location_id", "quantity"] as const
const WHOLE_NUMBER = /^\d+$/

export interface StockRow {
  readonly line: number
  readonly sku: string
  /** Empty when the vendor left it out. */
  readonly location_id: string
  readonly quantity: number
}

export interface StockFile {
  readonly rows: readonly StockRow[]
  readonly skipped: readonly SkippedRowDto[]
}

/** The file as a whole cannot be read, as opposed to a single bad row. */
export class StockFileError extends Error {
  override readonly name = "StockFileError"
}

function parseRecords(content: string) {
  try {
    return parseCsv(content)
  } catch (error) {
    if (error instanceof CsvSyntaxError) throw new StockFileError(error.message)
    throw error
  }
}

function findRowProblem(sku: string, quantity: string): string | null {
  if (!sku) return "SKU is missing"
  if (!WHOLE_NUMBER.test(quantity)) return "Quantity must be a whole number, 0 or more"
  if (Number(quantity) > MAX_QUANTITY) return `Quantity cannot be more than ${MAX_QUANTITY}`
  return null
}

/** Reads the vendor's file. Rows without a quantity are ignored, so a partly filled template is fine. */
export function readStockFile(content: string): StockFile {
  const [header, ...records] = parseRecords(content)
  const columns = header?.cells.map((name) => name.toLowerCase()) ?? []
  const missing = REQUIRED_COLUMNS.filter((name) => !columns.includes(name))
  if (missing.length > 0) {
    throw new StockFileError(
      `The first line must have the columns ${REQUIRED_COLUMNS.join(", ")}. Missing: ${missing.join(", ")}. ` +
        "Download the template and save it as a comma-separated CSV file."
    )
  }

  const readCell = (cells: readonly string[], name: (typeof REQUIRED_COLUMNS)[number]): string =>
    cells[columns.indexOf(name)] ?? ""

  const filled = records.filter(({ cells }) => readCell(cells, "quantity") !== "")
  if (filled.length === 0) throw new StockFileError("No row has a quantity. Fill in the quantity column and try again.")
  if (filled.length > MAX_FILLED_ROWS) {
    throw new StockFileError(`The file has ${filled.length} rows with a quantity. The limit is ${MAX_FILLED_ROWS} per file.`)
  }

  const rows: StockRow[] = []
  const skipped: SkippedRowDto[] = []
  for (const { line, cells } of filled) {
    const sku = readCell(cells, "sku")
    const location_id = readCell(cells, "location_id")
    const quantity = readCell(cells, "quantity")
    // An unquoted comma in a product name moves every later value, so the quantity cannot be trusted.
    const hasShiftedCells = cells.slice(columns.length).some((value) => value !== "")
    const reason = hasShiftedCells ? "Row has more values than the header" : findRowProblem(sku, quantity)
    if (reason) skipped.push({ line, sku, location_id, quantity, reason })
    else rows.push({ line, sku, location_id, quantity: Number(quantity) })
  }
  return { rows, skipped }
}
