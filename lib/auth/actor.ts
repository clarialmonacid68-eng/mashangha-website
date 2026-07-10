import type { AccountRole } from "@/lib/auth/guards";
import type { DomesticCurrentUser } from "@/lib/auth/repository";
import {
  getCurrentDomesticUser,
  requireDomesticUser,
  type DomesticSessionOptions,
} from "@/lib/auth/session";

export type RequestActor = DomesticCurrentUser;

export function getRequestActor(options: DomesticSessionOptions = {}) {
  return getCurrentDomesticUser(options);
}

export function requireRequestActor(options: DomesticSessionOptions = {}) {
  return requireDomesticUser(options);
}

export function requireActorRole<T extends RequestActor>(
  actor: T,
  role: AccountRole,
) {
  if (!actor.roles.includes(role)) {
    throw new Error("forbidden");
  }

  return actor;
}
