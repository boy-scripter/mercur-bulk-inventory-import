import { type MiddlewareRoute, defineMiddlewares } from "@medusajs/framework/http"
import { requirePermission } from "@mercurjs/core/api/utils/permissions-middleware"
import { MAX_BODY_SIZE } from "../lib/constants"

type Middleware = NonNullable<MiddlewareRoute["middlewares"]>[number]

// The cast is safe: Mercur signs in every /vendor route before these run, but Medusa types plugin routes as anonymous.
const canView = requirePermission("inventory_items", "view") as Middleware
const canEdit = requirePermission("inventory_items", "edit") as Middleware
const bodyParser = { sizeLimit: MAX_BODY_SIZE }

export default defineMiddlewares({
  routes: [
    { matcher: "/vendor/inventory-import", method: ["GET"], middlewares: [canView] },
    { matcher: "/vendor/inventory-import/locations", method: ["GET"], middlewares: [canView] },
    { matcher: "/vendor/inventory-import/template", method: ["GET"], middlewares: [canView] },
    { matcher: "/vendor/inventory-import/:id/skipped", method: ["GET"], middlewares: [canView] },
    { matcher: "/vendor/inventory-import/:id/resume", method: ["POST"], middlewares: [canEdit] },
    { matcher: "/vendor/inventory-import", method: ["POST"], bodyParser, middlewares: [canEdit] },
    { matcher: "/vendor/inventory-import/preview", method: ["POST"], bodyParser, middlewares: [canEdit] },
  ],
})
