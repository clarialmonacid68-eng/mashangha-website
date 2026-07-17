import { cookies } from "next/headers";

import { hashToken } from "@/lib/auth/domestic";
import {
  getDomesticAuthRepository,
  type DomesticAuthRepository,
  type DomesticCurrentUser,
} from "@/lib/auth/repository";
import type { AccountRole } from "@/lib/auth/guards";

export type DomesticSessionOptions = {
  repository?: DomesticAuthRepository;
  sessionToken?: string | null;
};

export async function getCurrentDomesticUser(
  options: DomesticSessionOptions = {},
): Promise<DomesticCurrentUser | null> {
  const rawSessionToken =
    "sessionToken" in options
      ? options.sessionToken
      : await readSessionCookie();

  if (!rawSessionToken) {
    return null;
  }

  const repository = options.repository ?? getDomesticAuthRepository();
  const user = await repository.findCurrentUserBySessionHash(
    hashToken(rawSessionToken),
  );

  if (!user || user.status !== "active" || user.isSuspended) {
    return null;
  }

  return user;
}

export async function requireDomesticUser(
  options: DomesticSessionOptions = {},
) {
  const user = await getCurrentDomesticUser(options);

  if (!user) {
    throw new Error("domestic_auth_required");
  }

  return user;
}

export function hasDomesticRole(
  user: DomesticCurrentUser,
  role: AccountRole,
) {
  return user.roles.includes(role);
}

async function readSessionCookie() {
  const cookieStore = await cookies();
  return cookieStore.get("msh_session")?.value ?? null;
}
