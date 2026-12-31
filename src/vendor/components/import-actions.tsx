import { Button, toast } from "@medusajs/ui"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import type { ImportDto } from "../../lib/api-types"
import { toMessage } from "../lib/browser"
import { HISTORY_KEY, inventoryImport } from "../lib/client"
import { downloadErrorsFile } from "../lib/errors-file"

const ContinueButton = ({ id }: { readonly id: string }) => {
  const queryClient = useQueryClient()
  const resume = useMutation({
    mutationFn: () => inventoryImport.$id.resume.mutate({ $id: id }),
    onSuccess: () => toast.success("The import continues"),
    onError: (error) => toast.error("The import could not be continued", { description: toMessage(error) }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: HISTORY_KEY }),
  })
  return (
    <Button
      size="small"
      variant="secondary"
      isLoading={resume.isPending}
      onClick={() => resume.mutate()}
      data-testid="inventory-import-continue"
    >
      Continue import
    </Button>
  )
}

const ErrorsButton = ({ id }: { readonly id: string }) => {
  const errors = useMutation({
    mutationFn: () => inventoryImport.$id.skipped.query({ $id: id }),
    onSuccess: ({ skipped }) => downloadErrorsFile(skipped),
    onError: (error) => toast.error(toMessage(error)),
  })
  return (
    <Button
      size="small"
      variant="transparent"
      isLoading={errors.isPending}
      onClick={() => errors.mutate()}
      data-testid="inventory-import-errors"
    >
      Download errors
    </Button>
  )
}

/** One button at a time, so the row fits on small screens. The errors are complete only when the import is. */
export const ImportActions = ({ row }: { readonly row: ImportDto }) => {
  if (row.is_stalled) return <ContinueButton id={row.id} />
  return row.skipped > 0 ? <ErrorsButton id={row.id} /> : null
}
