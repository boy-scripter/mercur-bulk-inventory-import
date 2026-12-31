import { Badge, Container, Heading, InlineTip, Skeleton, Table, Text } from "@medusajs/ui"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useState } from "react"
import type { ImportDto } from "../../lib/api-types"
import { formatDateTime, toMessage } from "../lib/browser"
import { HISTORY_KEY, inventoryImport } from "../lib/client"

const PAGE_SIZE = 10

const STATUS_BADGES = {
  completed: { label: "Completed", color: "green" },
  failed: { label: "Failed, nothing saved", color: "red" },
  processing: { label: "Not finished", color: "orange" },
} as const

const HistoryRow = ({ row }: { readonly row: ImportDto }) => {
  const badge = STATUS_BADGES[row.status]
  return (
    <Table.Row>
      <Table.Cell>{formatDateTime(row.created_at)}</Table.Cell>
      <Table.Cell>{row.file_name}</Table.Cell>
      <Table.Cell>{row.location_name ?? "From the file"}</Table.Cell>
      <Table.Cell>{row.mode === "add" ? "Added to stock" : "Set as total"}</Table.Cell>
      <Table.Cell><Badge size="2xsmall" color={badge.color}>{badge.label}</Badge></Table.Cell>
      <Table.Cell className="text-right">{row.saved}</Table.Cell>
      <Table.Cell className="text-right">{row.unchanged}</Table.Cell>
      <Table.Cell className="text-right">{row.skipped}</Table.Cell>
    </Table.Row>
  )
}

const HistoryBody = () => {
  const [page, setPage] = useState(0)
  const list = useQuery({
    queryKey: [...HISTORY_KEY, page],
    queryFn: () => inventoryImport.query({ limit: PAGE_SIZE, offset: page * PAGE_SIZE }),
    placeholderData: keepPreviousData,
  })
  if (list.isLoading) return <Skeleton className="m-6 h-32" />
  if (list.error) return <Text size="small" className="text-ui-fg-error px-6 py-4">{toMessage(list.error)}</Text>

  const imports = list.data?.imports ?? []
  const count = list.data?.count ?? 0
  if (count === 0) {
    return <Text size="small" className="text-ui-fg-subtle px-6 py-8 text-center">No files imported yet.</Text>
  }

  const pageCount = Math.ceil(count / PAGE_SIZE)
  return (
    <>
      {imports.some((row) => row.status === "processing") ? (
        <div className="px-6 py-4">
          <InlineTip label="An import did not finish" variant="warning">
            If it stays like this for more than a minute, check the stock of its SKUs before you upload the file again.
          </InlineTip>
        </div>
      ) : null}
      <div className="overflow-x-auto">
        <Table data-testid="inventory-import-history">
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Date</Table.HeaderCell>
              <Table.HeaderCell>File</Table.HeaderCell>
              <Table.HeaderCell>Location</Table.HeaderCell>
              <Table.HeaderCell>Mode</Table.HeaderCell>
              <Table.HeaderCell>Status</Table.HeaderCell>
              <Table.HeaderCell className="text-right">Saved</Table.HeaderCell>
              <Table.HeaderCell className="text-right">No change</Table.HeaderCell>
              <Table.HeaderCell className="text-right">Skipped</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>{imports.map((row) => <HistoryRow key={row.id} row={row} />)}</Table.Body>
        </Table>
      </div>
      <Table.Pagination
        count={count}
        pageSize={PAGE_SIZE}
        pageIndex={page}
        pageCount={pageCount}
        canPreviousPage={page > 0}
        canNextPage={page < pageCount - 1}
        previousPage={() => setPage((current) => current - 1)}
        nextPage={() => setPage((current) => current + 1)}
      />
    </>
  )
}

export const ImportHistory = () => (
  <Container className="divide-y p-0">
    <div className="px-6 py-4"><Heading level="h2">Past imports</Heading></div>
    <HistoryBody />
  </Container>
)
