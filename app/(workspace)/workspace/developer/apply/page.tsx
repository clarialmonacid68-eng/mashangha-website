import { redirect } from "next/navigation";

import { DeveloperApplicationForm } from "@/components/developers/developer-application-form";
import { requireRequestActor } from "@/lib/auth/actor";
import { createServiceClient } from "@/lib/auth/server";
import { createDeveloperApplicationFromForm } from "@/lib/domain/developers/form";
import { submitDeveloperApplication } from "@/lib/domain/developers/service";

async function submitApplication(formData: FormData) {
  "use server";

  const actor = await requireRequestActor();

  try {
    await submitDeveloperApplication(
      createServiceClient(),
      actor.id,
      createDeveloperApplicationFromForm(formData),
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "提交开发者认证失败";
    redirect(
      `/workspace/developer/apply?error=${encodeURIComponent(message)}`,
    );
  }

  redirect("/workspace/developer/profile?submitted=1");
}

export default async function DeveloperApplyPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;

  return (
    <div className="workspace-page">
      <DeveloperApplicationForm
        action={submitApplication}
        error={params.error ? decodeURIComponent(params.error) : undefined}
      />
    </div>
  );
}
