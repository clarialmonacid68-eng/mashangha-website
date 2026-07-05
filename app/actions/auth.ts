"use server";

import { redirect } from "next/navigation";

import { createClient } from "@/lib/auth/server";

export async function signOutToHome() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}
