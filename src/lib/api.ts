import type { EphemeralTokenResponse } from "../types/realtime";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;

export async function getEphemeralToken(): Promise<EphemeralTokenResponse> {
  const response = await fetch(`${API_BASE_URL}/realtime/session`, {
    method: "GET",
    headers: { "Content-Type": "application/json" },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to get token: ${response.status} - ${errorText}`);
  }

  return response.json();
}
