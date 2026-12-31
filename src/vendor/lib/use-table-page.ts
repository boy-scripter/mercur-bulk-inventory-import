import { useQueryParams } from "@mercurjs/dashboard-shared"

/** Mercur's DataTable keeps its page in the URL as `<prefix>_offset`. This reads the same value. */
export function useTableOffset(prefix: string): number {
  const { offset } = useQueryParams(["offset"], prefix)
  const parsed = Number(offset ?? 0)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0
}

export const offsetParam = (prefix: string): string => `${prefix}_offset`
