const FORMULA_START = /^[=+\-@\t\r]/
const GUARDED_FORMULA = /^'(?=[=+\-@\t\r])/
const BYTE_ORDER_MARK = /^\uFEFF/

type Cell = string | number | null

export interface CsvRecord {
  /** Line of the file where the record starts, counted from 1. */
  readonly line: number
  readonly cells: readonly string[]
}

export class CsvSyntaxError extends Error {
  override readonly name = "CsvSyntaxError"
}

/** Quotes a cell and stops spreadsheet apps from running text as a formula. */
function toCsvCell(value: Cell): string {
  if (value === null) return ""
  if (typeof value === "number") return String(value)
  const safe = FORMULA_START.test(value) ? `'${value}` : value
  return `"${safe.replace(/"/g, '""')}"`
}

export function toCsv(header: readonly string[], rows: readonly (readonly Cell[])[]): string {
  return [header, ...rows].map((row) => row.map(toCsvCell).join(",")).join("\r\n")
}

/** Trims a cell and removes the quote mark that `toCsv` puts before text such as "-10". */
const cleanCell = (value: string): string => value.trim().replace(GUARDED_FORMULA, "")

/** Reads comma-separated text, including quoted cells that hold commas, quotes or line breaks. */
export function parseCsv(text: string): readonly CsvRecord[] {
  const source = text.replace(BYTE_ORDER_MARK, "")
  const records: CsvRecord[] = []
  let cells: string[] = []
  let cell = ""
  let isQuoted = false
  let line = 1
  let recordLine = 1

  const endCell = (): void => {
    cells.push(cleanCell(cell))
    cell = ""
  }
  const endRecord = (): void => {
    endCell()
    if (cells.some((value) => value !== "")) records.push({ line: recordLine, cells })
    cells = []
  }

  for (let index = 0; index < source.length; index += 1) {
    const char = source.charAt(index)
    if (char === "\n") line += 1

    if (isQuoted) {
      if (char !== '"') {
        cell += char
      } else if (source.charAt(index + 1) === '"') {
        cell += '"'
        index += 1
      } else {
        isQuoted = false
      }
      continue
    }

    if (char === '"' && cell.trim() === "") {
      cell = ""
      isQuoted = true
    } else if (char === ",") {
      endCell()
    } else if (char === "\n") {
      endRecord()
      recordLine = line
    } else {
      cell += char
    }
  }

  if (isQuoted) throw new CsvSyntaxError(`Line ${recordLine}: a quoted value is not closed`)
  endRecord()
  return records
}
