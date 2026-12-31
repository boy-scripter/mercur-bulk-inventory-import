import { Container, InlineTip, StatusBadge, Text, createDataTableColumnHelper } from "@medusajs/ui"
import { DataTable, useDate } from "@mercurjs/dashboard-shared"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import type { ImportDto } from "../../lib/api-types"
import { toMessage } from "../lib/browser"
import { HISTORY_KEY, inventoryImport } from "../lib/client"
import { TABLE_PREFIX } from "../lib/constants"
import { useTableOffset } from "../lib/use-table-page"

const PAGE_SIZE = 10

const STATUS_BADGES = {
  completed: { label: "Completed", color: "green" },
  failed: { label: "Failed, nothing saved", color: "red" },
  processing: { label: "Not finished", color: "orange" },
} as const

const DateTime = ({ value }: { readonly value: string }) => {
  const { getFullDate } = useDate()
  return <>{getFullDate({ date: value, includeTime: true })}</>
}

const ImportStatus = ({ status }: { readonly status: ImportDto["status"] }) => {
  const badge = STATUS_BADGES[status]
  return <StatusBadge color={badge.color}>{badge.label}</StatusBadge>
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
  columnHelper.accessor("status", { header: "Status", cell: ({ getValue }) => <ImportStatus status={getValue()} /> }),
  countColumn("saved", "Saved"),
  countColumn("unchanged", "No change"),
  countColumn("skipped", "Skipped"),
]

export const ImportHistory = () => {
  const offset = useTableOffset(TABLE_PREFIX.history)
  const list = useQuery({
    queryKey: [...HISTORY_KEY, offset],
    queryFn: () => inventoryImport.query({ limit: PAGE_SIZE, offset }),
    placeholderData: keepPreviousData,
  })
  const imports = list.data?.imports ?? []

  return (
    <Container className="divide-y p-0" data-testid="inventory-import-history">
      {imports.some((row) => row.status === "processing") ? (
        <div className="px-6 py-4">
          <InlineTip label="An import did not finish" variant="warning">
            If it stays like this for more than a minute, check the stock of its SKUs before you upload the file again.
          </InlineTip>
        </div>
      ) : null}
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
