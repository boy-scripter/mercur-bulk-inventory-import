import { Container, StatusBadge, Text, createDataTableColumnHelper } from "@medusajs/ui"
import { DataTable, useDate } from "@mercurjs/dashboard-shared"
import type { ImportDto } from "../../lib/api-types"
import { toMessage } from "../lib/browser"
import { TABLE_PREFIX } from "../lib/constants"
import { useImportHistory } from "../lib/use-import-history"
import { useTableOffset } from "../lib/use-table-page"
import { ImportActions } from "./import-actions"

const PAGE_SIZE = 10

const STATUS_BADGES = {
  completed: { label: "Completed", color: "green" },
  failed: { label: "Failed", color: "red" },
  queued: { label: "Waiting", color: "grey" },
  processing: { label: "Importing", color: "blue" },
} as const

const DateTime = ({ value }: { readonly value: string }) => {
  const { getFullDate } = useDate()
  return <>{getFullDate({ date: value, includeTime: true })}</>
}

const ImportStatus = ({ row }: { readonly row: ImportDto }) => {
  if (row.is_stalled) return <StatusBadge color="orange">Stopped</StatusBadge>
  const { label, color } = STATUS_BADGES[row.status]
  const doneCount = row.saved + row.unchanged + row.skipped
  return (
    <StatusBadge color={color}>
      {row.status === "processing" ? `${label} ${doneCount} of ${row.total}` : label}
    </StatusBadge>
  )
}

const columnHelper = createDataTableColumnHelper<ImportDto>()
const countColumn = (key: "saved" | "unchanged" | "skipped", header: string) =>
  columnHelper.accessor(key, {
    header,
    headerAlign: "right",
    cell: ({ getValue }) => <div className="text-right">{getValue()}</div>,
  })

const columns = [
  columnHelper.accessor("created_at", { header: "Date", cell: ({ getValue }) => <DateTime value={getValue()} /> }),
  columnHelper.accessor("file_name", { header: "File" }),
  columnHelper.accessor("location_name", { header: "Location", cell: ({ getValue }) => getValue() ?? "From the file" }),
  columnHelper.accessor("mode", {
    header: "Mode",
    cell: ({ getValue }) => (getValue() === "add" ? "Added to stock" : "Set as total"),
  }),
  columnHelper.accessor("status", { header: "Status", cell: ({ row }) => <ImportStatus row={row.original} /> }),
  countColumn("saved", "Saved"),
  countColumn("unchanged", "No change"),
  countColumn("skipped", "Skipped"),
  columnHelper.display({ id: "actions", header: "", cell: ({ row }) => <ImportActions row={row.original} /> }),
]

export const ImportHistory = () => {
  const offset = useTableOffset(TABLE_PREFIX.history)
  const list = useImportHistory(PAGE_SIZE, offset)
  const imports = list.data?.imports ?? []

  return (
    <Container className="divide-y p-0" data-testid="inventory-import-history">
      {list.error ? (
        <Text size="small" className="text-ui-fg-error px-6 py-4">{toMessage(list.error)}</Text>
      ) : (
        <DataTable
          data={[...imports]}
          columns={columns}
          getRowId={(row) => row.id}
          rowCount={list.data?.count ?? 0}
          pageSize={PAGE_SIZE}
          prefix={TABLE_PREFIX.history}
          isLoading={list.isLoading}
          enableSearch={false}
          heading="Past imports"
          headingLevel="h2"
          emptyState={{ empty: { heading: "No imports yet", description: "Files you import are listed here." } }}
        />
      )}
    </Container>
  )
}
