import { supabase } from "@/integrations/supabase/client";

export async function adminApi<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session)
    throw new Error("Your session has expired. Please sign in again.");

  const response = await fetch(path, {
    ...init,
    headers: {
      ...init?.headers,
      authorization: `Bearer ${session.access_token}`,
    },
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: unknown;
    } | null;
    throw new Error(
      typeof payload?.error === "string"
        ? payload.error
        : "Admin request failed",
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
