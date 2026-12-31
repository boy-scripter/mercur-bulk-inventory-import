const FALLBACK_MESSAGE = "Something went wrong. Please try again."

export const toMessage = (error: unknown): string =>
  error instanceof Error && error.message ? error.message : FALLBACK_MESSAGE

export const formatDateTime = (value: string): string =>
  new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })

export function downloadCsv(filename: string, csv: string): void {
  // The byte order mark makes Excel read product names as UTF-8.
  const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }))
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}
