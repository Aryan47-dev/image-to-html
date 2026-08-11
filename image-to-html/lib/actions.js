"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { CREDENTIALS, SESSION_COOKIE, SESSION_VALUE } from "@/lib/auth";

export async function login(prevState, formData) {
  const username = formData.get("username");
  const password = formData.get("password");

  if (username !== CREDENTIALS.username || password !== CREDENTIALS.password) {
    return { error: "Invalid username or password." };
  }

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, SESSION_VALUE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24,
  });

  redirect("/dashboard");
}

export async function logout() {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
  redirect("/login");
}
