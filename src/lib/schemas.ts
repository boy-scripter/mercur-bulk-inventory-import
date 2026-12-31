import { z } from "zod"
import { IMPORT_MODES } from "./api-types"
import { IMPORT_ID_PREFIX, MAX_FILE_CHARS } from "./constants"
import { invalidInput } from "./errors"

const MAX_FILE_NAME = 255
const DEFAULT_LIMIT = 10
const MAX_LIMIT = 100
const IMPORT_ID = new RegExp(`^${IMPORT_ID_PREFIX}_[0-9A-Z]{26}$`)

export const previewSchema = z.strictObject({
  file_name: z.string().trim().min(1).max(MAX_FILE_NAME),
  content: z.string().min(1, "The file is empty").max(MAX_FILE_CHARS, "The file is too large"),
  mode: z.enum(IMPORT_MODES),
  location_id: z.string().min(1).nullable(),
})

export const applySchema = previewSchema.extend({
  import_id: z.string().regex(IMPORT_ID, "Check the file again before importing"),
})

export const listSchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
  offset: z.coerce.number().int().min(0).default(0),
})

export const idSchema = z.object({ id: z.string().min(1) })

export const templateSchema = z.object({ location_id: z.string().min(1).optional() })

const describeIssue = (issue: z.core.$ZodIssue): string =>
  issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message

/** Parses external input and answers with a readable 400 when it is wrong. */
export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (parsed.success) return parsed.data
  throw invalidInput(parsed.error.issues.map(describeIssue).join("; "))
}
