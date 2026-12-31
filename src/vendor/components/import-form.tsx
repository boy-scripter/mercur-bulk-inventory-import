import { Button, Container, Heading, InlineTip, Label, RadioGroup, Select, Text, toast, usePrompt } from "@medusajs/ui"
import { Trash } from "@medusajs/icons"
import { FilePreview, FileUpload, type FileType, useDate } from "@mercurjs/dashboard-shared"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useSearchParams } from "react-router-dom"
import type { ImportMode, ImportRequest, PreviewResponse, SkippedRowDto } from "../../lib/api-types"
import { MAX_FILE_CHARS, MAX_FILLED_ROWS } from "../../lib/constants"
import { downloadCsv, toMessage } from "../lib/browser"
import { HISTORY_KEY, LOCATIONS_KEY, inventoryImport } from "../lib/client"
import { TABLE_PREFIX } from "../lib/constants"
import { offsetParam } from "../lib/use-table-page"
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

const CSV_FORMATS = [".csv", "text/csv"]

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
  const { getFullDate } = useDate()
  const [, setSearchParams] = useSearchParams()

  const locationList = useQuery({ queryKey: LOCATIONS_KEY, queryFn: () => inventoryImport.locations.query() })
  const locations = locationList.data?.locations ?? []
  const [firstLocation, ...otherLocations] = locations
  // With several locations the vendor has to choose. Guessing could put stock in the wrong store.
  const selectedLocation = location || (firstLocation && otherLocations.length === 0 ? firstLocation.id : "")
  const chosenLocationId = selectedLocation === "" || selectedLocation === LOCATION_FROM_FILE ? null : selectedLocation

  /** Shows a new result from its first page. The tables keep their page in the URL. */
  const showResult = (nextChecked: CheckedFile | null, nextSkipped: readonly SkippedRowDto[]): void => {
    setChecked(nextChecked)
    setSkipped(nextSkipped)
    setSearchParams(
      (params) => {
        params.delete(offsetParam(TABLE_PREFIX.changes))
        params.delete(offsetParam(TABLE_PREFIX.skipped))
        return params
      },
      { replace: true }
    )
  }
  const clearResult = (): void => showResult(null, [])
  const clearFile = (): void => {
    setUpload(null)
    setInputKey((current) => current + 1)
  }

  const check = useMutation({
    mutationFn: async (request: ImportRequest): Promise<CheckedFile> => ({
      request,
      preview: await inventoryImport.preview.mutate(request),
    }),
    onSuccess: (result) => showResult(result, result.preview.skipped),
    onError: (error) => toast.error("The file could not be checked", { description: toMessage(error) }),
  })

  const apply = useMutation({
    mutationFn: ({ request, preview }: CheckedFile) =>
      inventoryImport.mutate({ ...request, import_id: preview.import_id }),
    onSuccess: (result) => {
      toast.success("Import started", {
        description: `${result.import.total} rows. You can leave this page. The progress is under Past imports.`,
      })
      clearFile()
    },
    onError: (error) => toast.error("The import could not be started", { description: toMessage(error) }),
    onSettled: async () => {
      // The check belongs to one import only. Its numbers are out of date now.
      clearResult()
      await queryClient.invalidateQueries({ queryKey: HISTORY_KEY })
    },
  })

  const isBusy = check.isPending || apply.isPending

  const pickFile = async (files: readonly FileType[]): Promise<void> => {
    // Mercur's upload box makes an image preview URL for every file. A CSV does not need it.
    files.forEach(({ url }) => URL.revokeObjectURL(url))
    const file = files[0]?.file
    if (!file) return
    clearResult()
    // A dropped file skips the browser's own file type filter.
    if (!file.name.toLowerCase().endsWith(".csv")) {
      toast.error("Only CSV files can be imported", { description: "In Excel, use Save as and choose CSV." })
      clearFile()
      return
    }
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

  const removeFile = (): void => {
    clearResult()
    clearFile()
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
        description: `This file was already imported on ${getFullDate({ date: lastImportedAt, includeTime: true })}. Importing it again adds the units a second time.`,
        confirmText: "Add again",
        cancelText: "Cancel",
      })
      if (!isConfirmed) return
    }
    apply.mutate(target)
  }

  return (
    <>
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
            <Label size="small" weight="plus">Stock file</Label>
            {upload ? (
              <FilePreview
                filename={upload.file_name}
                loading={isBusy}
                activity={apply.isPending ? "Starting..." : "Checking..."}
                actions={[{ actions: [{ label: "Remove", icon: <Trash />, onClick: removeFile }] }]}
              />
            ) : (
              <FileUpload
                key={inputKey}
                label="Upload a CSV file"
                hint="Drag and drop the file here or click to choose it."
                formats={CSV_FORMATS}
                multiple={false}
                onUploaded={(files) => void pickFile(files)}
              />
            )}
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
      </Container>
      <SkippedRows rows={skipped} />
      {checked ? (
        <ChangesTable
          changes={checked.preview.changes}
          skippedCount={skipped.length}
          isImporting={apply.isPending}
          onImport={() => void confirmAndApply(checked)}
        />
      ) : null}
    </>
  )
}
