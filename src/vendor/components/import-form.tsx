import { Button, Container, Heading, InlineTip, Input, Label, RadioGroup, Select, Text, toast, usePrompt } from "@medusajs/ui"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ChangeEvent, useState } from "react"
import type { ImportMode, ImportRequest, PreviewResponse, SkippedRowDto } from "../../lib/api-types"
import { MAX_FILE_CHARS, MAX_FILLED_ROWS } from "../../lib/constants"
import { downloadCsv, formatDateTime, toMessage } from "../lib/browser"
import { LOCATIONS_KEY, inventoryImport } from "../lib/client"
import { ChangesTable } from "./changes-table"
import { SkippedRows } from "./skipped-rows"

interface StockUpload {
  readonly file_name: string
  readonly content: string
}

/** What was checked and what the check said. Kept together, so the confirmed file is always the previewed one. */
interface CheckedFile {
  readonly request: ImportRequest
  readonly preview: PreviewResponse
}

/** Select items need a value, so "the file decides" has one of its own. */
const LOCATION_FROM_FILE = "from-file"

const isImportMode = (value: string): value is ImportMode => value === "set" || value === "add"

const TemplateButton = ({ locationId }: { readonly locationId: string | null }) => {
  const template = useMutation({
    mutationFn: () => inventoryImport.template.query(locationId ? { location_id: locationId } : {}),
    onSuccess: ({ filename, csv }) => downloadCsv(filename, csv),
    onError: (error) => toast.error(toMessage(error)),
  })
  return (
    <Button
      size="small"
      variant="secondary"
      isLoading={template.isPending}
      onClick={() => template.mutate()}
      data-testid="inventory-import-template"
    >
      Download template
    </Button>
  )
}

export const ImportForm = () => {
  const [upload, setUpload] = useState<StockUpload | null>(null)
  const [mode, setMode] = useState<ImportMode>("set")
  const [location, setLocation] = useState("")
  const [checked, setChecked] = useState<CheckedFile | null>(null)
  const [skipped, setSkipped] = useState<readonly SkippedRowDto[]>([])
  // A new key empties the file input, so the same file can be picked again after a correction.
  const [inputKey, setInputKey] = useState(0)
  const queryClient = useQueryClient()
  const prompt = usePrompt()

  const locationList = useQuery({ queryKey: LOCATIONS_KEY, queryFn: () => inventoryImport.locations.query() })
  const locations = locationList.data?.locations ?? []
  const [firstLocation, ...otherLocations] = locations
  // With several locations the vendor has to choose. Guessing could put stock in the wrong store.
  const selectedLocation = location || (firstLocation && otherLocations.length === 0 ? firstLocation.id : "")
  const chosenLocationId = selectedLocation === "" || selectedLocation === LOCATION_FROM_FILE ? null : selectedLocation

  const clearResult = (): void => {
    setChecked(null)
    setSkipped([])
  }
  const clearFile = (): void => {
    setUpload(null)
    setInputKey((current) => current + 1)
  }

  const check = useMutation({
    mutationFn: async (request: ImportRequest): Promise<CheckedFile> => ({
      request,
      preview: await inventoryImport.preview.mutate(request),
    }),
    onSuccess: (result) => {
      setChecked(result)
      setSkipped(result.preview.skipped)
    },
    onError: (error) => toast.error("The file could not be checked", { description: toMessage(error) }),
  })

  const apply = useMutation({
    mutationFn: ({ request, preview }: CheckedFile) =>
      inventoryImport.mutate({ ...request, import_id: preview.import_id }),
    onSuccess: (result) => {
      toast.success(`Stock saved for ${result.import.saved} rows`)
      setSkipped(result.skipped)
      clearFile()
    },
    onError: (error) => toast.error("The import did not complete", { description: toMessage(error) }),
    onSettled: async () => {
      // The check belongs to one import only. Its numbers are out of date now.
      setChecked(null)
      await queryClient.invalidateQueries()
    },
  })

  const isBusy = check.isPending || apply.isPending

  const pickFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    clearResult()
    setUpload(null)
    if (!file) return
    try {
      const content = await file.text()
      if (content.length > MAX_FILE_CHARS) {
        toast.error("The file is too large", { description: "Delete the rows you do not need and try again." })
        clearFile()
        return
      }
      setUpload({ file_name: file.name, content })
    } catch (error) {
      toast.error("The file could not be read", { description: toMessage(error) })
      clearFile()
    }
  }

  const changeMode = (value: string): void => {
    if (!isImportMode(value)) return
    setMode(value)
    clearResult()
  }

  const changeLocation = (value: string): void => {
    setLocation(value)
    clearResult()
  }

  const confirmAndApply = async (target: CheckedFile): Promise<void> => {
    const { last_imported_at: lastImportedAt } = target.preview
    const isRepeatedAdd = target.request.mode === "add" && lastImportedAt !== null
    if (isRepeatedAdd) {
      const isConfirmed = await prompt({
        title: "Add the same stock again?",
        description: `This file was already added on ${formatDateTime(lastImportedAt)}. Importing it again adds the units a second time.`,
        confirmText: "Add again",
        cancelText: "Cancel",
      })
      if (!isConfirmed) return
    }
    apply.mutate(target)
  }

  const changes = checked?.preview.changes ?? []
  const saveCount = changes.filter((change) => change.action !== "unchanged").length

  return (
    <Container className="divide-y p-0" data-testid="inventory-import-form">
      <div className="flex items-center justify-between gap-x-4 px-6 py-4">
        <div>
          <Heading level="h1">Import stock</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            Update the stock of many SKUs from one CSV file.
          </Text>
        </div>
        <TemplateButton locationId={chosenLocationId} />
      </div>
      <div className="flex flex-col gap-y-6 px-6 py-4">
        <InlineTip label="How to fill in the file">
          {`Enter numbers in the quantity column only. Rows with an empty quantity are ignored. Up to ${MAX_FILLED_ROWS} filled rows per file. In Excel, save as CSV.`}
        </InlineTip>
        <div className="flex flex-col gap-y-2">
          <Label size="small" weight="plus" htmlFor="inventory-import-location">Stock location</Label>
          <Select value={selectedLocation} onValueChange={changeLocation} disabled={isBusy || locationList.isLoading}>
            <Select.Trigger id="inventory-import-location" data-testid="inventory-import-location">
              <Select.Value placeholder="Choose where this stock is" />
            </Select.Trigger>
            <Select.Content>
              {locations.map(({ id, name }) => <Select.Item key={id} value={id}>{name}</Select.Item>)}
              {otherLocations.length > 0 ? (
                <Select.Item value={LOCATION_FROM_FILE}>Several locations (use the location_id column)</Select.Item>
              ) : null}
            </Select.Content>
          </Select>
          {locationList.error ? (
            <Text size="small" className="text-ui-fg-error">{toMessage(locationList.error)}</Text>
          ) : null}
          {locationList.isSuccess && locations.length === 0 ? (
            <Text size="small" className="text-ui-fg-error">Add a stock location in your store settings first.</Text>
          ) : null}
        </div>
        <div className="flex flex-col gap-y-2">
          <Label size="small" weight="plus" htmlFor="inventory-import-file">Stock file</Label>
          <Input
            key={inputKey}
            id="inventory-import-file"
            type="file"
            accept=".csv,text/csv"
            disabled={isBusy}
            onChange={(event) => void pickFile(event)}
          />
        </div>
        <RadioGroup value={mode} onValueChange={changeMode} disabled={isBusy} aria-label="What the quantity means">
          <RadioGroup.ChoiceBox
            value="set"
            label="Set as new total"
            description="A quantity of 50 makes the stock 50."
          />
          <RadioGroup.ChoiceBox
            value="add"
            label="Add to current stock"
            description="A quantity of 50 adds 50 units to the stock you have now."
          />
        </RadioGroup>
        <div className="flex justify-end">
          <Button
            size="small"
            variant={checked ? "secondary" : "primary"}
            disabled={!upload || !selectedLocation || isBusy}
            isLoading={check.isPending}
            onClick={() => (upload ? check.mutate({ ...upload, mode, location_id: chosenLocationId }) : undefined)}
            data-testid="inventory-import-check"
          >
            Check file
          </Button>
        </div>
      </div>
      {checked ? (
        <div className="flex items-center justify-between gap-x-4 px-6 py-4">
          <Text size="small" weight="plus">
            {`${saveCount} to save, ${changes.length - saveCount} without change, ${skipped.length} with errors`}
          </Text>
          <Button
            size="small"
            disabled={saveCount === 0 || isBusy}
            isLoading={apply.isPending}
            onClick={() => void confirmAndApply(checked)}
            data-testid="inventory-import-apply"
          >
            {`Import ${saveCount} rows`}
          </Button>
        </div>
      ) : null}
      <SkippedRows rows={skipped} />
      {checked ? <ChangesTable key={checked.preview.import_id} changes={changes} /> : null}
    </Container>
  )
}
