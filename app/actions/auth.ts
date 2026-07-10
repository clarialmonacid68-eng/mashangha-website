"use server";

import { redirect } from "next/navigation";

import { signOutDomesticAction } from "@/app/(auth)/actions";

export async function signOutToHome() {
  await signOutDomesticAction();
  redirect("/");
}

export async function signOutToLogin() {
  await signOutDomesticAction();
  redirect("/login");
}
