export const IMPORT_MODES = ["set", "add"] as const
export type ImportMode = (typeof IMPORT_MODES)[number]

export const IMPORT_STATUSES = ["queued", "processing", "completed", "failed"] as const
export type ImportStatus = (typeof IMPORT_STATUSES)[number]

/** A row that can be saved. `current` is null when the SKU is not stocked at the location yet. */
export interface ImportChangeDto {
  readonly line: number
  readonly sku: string
  readonly location_name: string
  readonly quantity: number
  readonly current: number | null
  readonly next: number
  readonly action: "create" | "update" | "unchanged"
  /** True when the offer has no stock item yet, so the import also creates one. */
  readonly creates_item: boolean
  /** False when stock tracking is off for the offer, so the quantity does not limit sales. */
  readonly is_tracked: boolean
}

export interface SkippedRowDto {
  readonly line: number
  readonly sku: string
  readonly location_id: string
  readonly quantity: string
  readonly reason: string
}

export interface ImportRequest {
  readonly file_name: string
  readonly content: string
  readonly mode: ImportMode
  /** The location the vendor chose. Null means that each row names its own. */
  readonly location_id: string | null
}

export interface LocationDto {
  readonly id: string
  readonly name: string
}

export interface LocationsResponse {
  readonly locations: readonly LocationDto[]
}

export interface ApplyImportRequest extends ImportRequest {
  readonly import_id: string
}

export interface PreviewResponse {
  /** Send it back to apply the file. One id is applied once, so a double click cannot add stock twice. */
  readonly import_id: string
  readonly changes: readonly ImportChangeDto[]
  readonly skipped: readonly SkippedRowDto[]
  /** When the same content was last imported in the same mode, if ever. */
  readonly last_imported_at: string | null
}

/** The import runs in the background. Its progress is in the import list. */
export interface StartImportResponse {
  readonly import: ImportDto
}

export interface SkippedRowsResponse {
  readonly skipped: readonly SkippedRowDto[]
}

export interface ImportDto {
  readonly id: string
  readonly file_name: string
  readonly mode: ImportMode
  /** Null when each row named its own location. */
  readonly location_name: string | null
  readonly status: ImportStatus
  /** True when the import is not finished and no worker is on it. */
  readonly is_stalled: boolean
  /** Rows of the file with a quantity. */
  readonly total: number
  readonly saved: number
  readonly unchanged: number
  readonly skipped: number
  readonly created_at: string
}

export interface ImportListResponse {
  readonly imports: readonly ImportDto[]
  readonly count: number
  readonly limit: number
  readonly offset: number
}

export interface TemplateResponse {
  readonly filename: string
  readonly csv: string
}
