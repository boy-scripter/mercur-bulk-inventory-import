import { Badge, Table } from "@medusajs/ui"
import { useState } from "react"
import type { ImportChangeDto } from "../../lib/api-types"

const PAGE_SIZE = 20

const ACTION_BADGES = {
  create: { label: "New at location", color: "blue" },
  update: { label: "Update", color: "green" },
  unchanged: { label: "No change", color: "grey" },
} as const

interface ChangesTableProps {
  readonly changes: readonly ImportChangeDto[]
}

export const ChangesTable = ({ changes }: ChangesTableProps) => {
  const [page, setPage] = useState(0)
  if (changes.length === 0) return null

  const pageCount = Math.ceil(changes.length / PAGE_SIZE)
  const start = page * PAGE_SIZE
  return (
    <div data-testid="inventory-import-changes">
      <div className="overflow-x-auto">
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>SKU</Table.HeaderCell>
              <Table.HeaderCell>Location</Table.HeaderCell>
              <Table.HeaderCell className="text-right">Current stock</Table.HeaderCell>
              <Table.HeaderCell className="text-right">New stock</Table.HeaderCell>
              <Table.HeaderCell>Result</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {changes.slice(start, start + PAGE_SIZE).map((change) => {
              const badge = ACTION_BADGES[change.action]
              return (
                <Table.Row key={change.line}>
                  <Table.Cell>{change.sku}</Table.Cell>
                  <Table.Cell>{change.location_name}</Table.Cell>
                  <Table.Cell className="text-right">{change.current ?? "-"}</Table.Cell>
                  <Table.Cell className="text-right">{change.next}</Table.Cell>
                  <Table.Cell>
                    <div className="flex gap-x-2">
                      <Badge size="2xsmall" color={badge.color}>{badge.label}</Badge>
                      {change.creates_item ? <Badge size="2xsmall" color="purple">New stock item</Badge> : null}
                      {change.is_tracked ? null : <Badge size="2xsmall" color="orange">Stock not tracked</Badge>}
                    </div>
                  </Table.Cell>
                </Table.Row>
              )
            })}
          </Table.Body>
        </Table>
      </div>
      <Table.Pagination
        count={changes.length}
        pageSize={PAGE_SIZE}
        pageIndex={page}
        pageCount={pageCount}
        canPreviousPage={page > 0}
        canNextPage={page < pageCount - 1}
        previousPage={() => setPage((current) => current - 1)}
        nextPage={() => setPage((current) => current + 1)}
      />
    </div>
  )
}
