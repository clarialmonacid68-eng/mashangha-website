import type { ReactNode } from "react";

import { SiteFooter } from "@/components/marketing/site-footer";
import { SiteHeader } from "@/components/marketing/site-header";
import { getRequestActor } from "@/lib/auth/actor";

export default async function MarketingLayout({
  children,
}: {
  children: ReactNode;
}) {
  const actor = await getRequestActor();

  return (
    <>
      <SiteHeader userEmail={actor?.email ?? null} />
      {children}
      <SiteFooter />
    </>
  );
}
