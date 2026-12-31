import type { AuthenticatedMedusaRequest, MedusaRequest } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { satisfiesRight } from "@mercurjs/core/permissions/registry"
import type { PermissionMap } from "@mercurjs/types"
import type { Actor } from "./import-file"

interface SellerContext {
  readonly seller_id?: string
}

interface RequestWithSellerContext extends MedusaRequest {
  readonly seller_context?: SellerContext
}

/**
 * Returns the verified acting seller id for a `/vendor/*` request.
 *
 * `@mercurjs/core` applies `authenticate("member")` and `ensureSellerMiddleware` to every `/vendor/*` route
 * (including plugin routes), populating `req.seller_context.seller_id` after verifying `SellerMember` membership.
 * Never trust a raw `x-seller-id` header directly.
 */
export function getSellerId(req: MedusaRequest): string {
  const sellerId = (req as RequestWithSellerContext).seller_context?.seller_id?.trim()
  if (!sellerId) {
    throw new MedusaError(MedusaError.Types.UNAUTHORIZED, "Missing verified seller context on request")
  }
  return sellerId
}

interface RequestWithPermissions extends AuthenticatedMedusaRequest {
  readonly permissions?: PermissionMap
  readonly permissions_enforced?: boolean
}

/** Mercur checks member rights only when a permissions module is installed. Without one, every member has them all. */
function canEditOffers(req: AuthenticatedMedusaRequest): boolean {
  const { permissions, permissions_enforced: isEnforced } = req as RequestWithPermissions
  return !isEnforced || satisfiesRight(permissions?.["offers"], "edit")
}

export const getActor = (req: AuthenticatedMedusaRequest): Actor => ({
  sellerId: getSellerId(req),
  memberId: req.auth_context.actor_id,
  canEditOffers: canEditOffers(req),
})
