import type { AccessScope } from "../lib/access-scope.js";
import type { ModuleKey, PermissionKey } from "@daljir/types";
import type { Membership, Role, User } from "@prisma/client";

export type AuthContext = {
  userId: string;
  sessionId: string;
  user: User;
};

export type TenantContext = {
  businessId: string;
  membership: Membership & { role: Role };
  permissions: PermissionKey[];
  modules: ModuleKey[];
  /** Branches and warehouses this member may work in; `null` means all. */
  scope: AccessScope;
};

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      tenant?: TenantContext;
      /** Set when the request came in with an external API key. */
      apiKey?: { id: string; name: string; prefix: string; scopes: string[] };
    }
  }
}

export {};
