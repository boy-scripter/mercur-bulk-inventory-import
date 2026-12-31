import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef } from "react"
import type { ImportDto } from "../../lib/api-types"
import { HISTORY_KEY, inventoryImport } from "./client"

const REFRESH_MS = 2000

const isUnfinished = ({ status }: ImportDto): boolean => status === "queued" || status === "processing"

/** The vendor's imports. Refreshes by itself only while one of them is not finished. */
export function useImportHistory(limit: number, offset: number) {
  const queryClient = useQueryClient()
  const list = useQuery({
    queryKey: [...HISTORY_KEY, offset],
    queryFn: () => inventoryImport.query({ limit, offset }),
    placeholderData: keepPreviousData,
    refetchInterval: ({ state }) => (state.data?.imports.some(isUnfinished) ? REFRESH_MS : false),
  })
  const imports = list.data?.imports ?? []

  // Tried once per import. After that the vendor has the Continue button.
  const resumedIds = useRef(new Set<string>())
  const stalledId = imports.find((row) => row.is_stalled)?.id
  useEffect(() => {
    if (stalledId === undefined || resumedIds.current.has(stalledId)) return
    resumedIds.current.add(stalledId)
    // A member who may only look gets a refusal here. That is no problem to report.
    inventoryImport.$id.resume.mutate({ $id: stalledId }).catch(() => undefined)
  }, [stalledId])

  // Stock changed when an import ends, so other pages must not show old numbers.
  const finishedIds = list.data?.imports.filter((row) => !isUnfinished(row)).map(({ id }) => id).join()
  const knownFinishedIds = useRef<string>()
  useEffect(() => {
    if (finishedIds === undefined || finishedIds === knownFinishedIds.current) return
    const isFirstLoad = knownFinishedIds.current === undefined
    knownFinishedIds.current = finishedIds
    if (!isFirstLoad) void queryClient.invalidateQueries()
  }, [finishedIds, queryClient])

  return list
}
