const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";

type ApiErr = { error?: { message?: string } };

async function parseJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

function authHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

export type SupportStatus = "open" | "pending" | "resolved" | "closed";
export type SupportCategory = "billing" | "technical" | "feature" | "general";
export type SupportPriority = "normal" | "high" | "urgent";

export type SupportTicketDTO = {
  id: number;
  user_id: string;
  user_email?: string;
  subject: string;
  category: SupportCategory;
  priority: SupportPriority;
  status: SupportStatus;
  created_at: string;
  updated_at: string;
  last_message_at: string;
  last_message_text?: string;
  last_message_sender_type?: "user" | "admin" | "";
};

export type SupportMessageDTO = {
  id: number;
  ticket_id: number;
  sender_type: "user" | "admin";
  sender_user_id?: string;
  sender_name: string;
  body: string;
  created_at: string;
};

export type SupportEventDTO = {
  id: number;
  ticket_id: number;
  event_type: string;
  actor_type: string;
  actor_name: string;
  details: string;
  created_at: string;
};

export type SupportThreadDTO = {
  ticket: SupportTicketDTO;
  messages: SupportMessageDTO[];
  events: SupportEventDTO[];
};

export type SupportTelegramSettingsDTO = {
  enabled: boolean;
  bot_token: string;
  chat_id: string;
  webhook_secret: string;
  message_template: string;
  create_new_topic_on_reopen: boolean;
};

export async function listUserSupportTickets(
  token: string,
  params?: { status?: "all" | SupportStatus; q?: string; limit?: number; offset?: number },
): Promise<SupportTicketDTO[]> {
  const qs = new URLSearchParams();
  if (params?.status && params.status !== "all") qs.set("status", params.status);
  if (params?.q) qs.set("q", params.q);
  if (params?.limit != null) qs.set("limit", String(params.limit));
  if (params?.offset != null) qs.set("offset", String(params.offset));
  const res = await fetch(`${API_BASE}/support/tickets${qs.size ? `?${qs}` : ""}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: { tickets?: SupportTicketDTO[] } } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not load support tickets");
  return data.data?.tickets ?? [];
}

export async function getUserSupportTicket(token: string, ticketID: number): Promise<SupportThreadDTO> {
  const res = await fetch(`${API_BASE}/support/tickets/${encodeURIComponent(String(ticketID))}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: SupportThreadDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not load support ticket");
  if (!data.data) throw new Error("Invalid support ticket response");
  return data.data;
}

export async function createUserSupportTicket(
  token: string,
  body: { subject: string; category: SupportCategory; priority: SupportPriority; description: string },
): Promise<SupportThreadDTO> {
  const res = await fetch(`${API_BASE}/support/tickets`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: SupportThreadDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not create support ticket");
  if (!data.data) throw new Error("Invalid support ticket response");
  return data.data;
}

export async function postUserSupportMessage(
  token: string,
  ticketID: number,
  body: { body: string },
): Promise<SupportThreadDTO> {
  const res = await fetch(`${API_BASE}/support/tickets/${encodeURIComponent(String(ticketID))}/messages`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: SupportThreadDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not send message");
  if (!data.data) throw new Error("Invalid support ticket response");
  return data.data;
}

export async function patchUserSupportStatus(
  token: string,
  ticketID: number,
  status: SupportStatus,
): Promise<SupportThreadDTO> {
  const res = await fetch(`${API_BASE}/support/tickets/${encodeURIComponent(String(ticketID))}/status`, {
    method: "PATCH",
    headers: authHeaders(token),
    body: JSON.stringify({ status }),
  });
  const data = (await parseJson(res)) as { data?: SupportThreadDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not update status");
  if (!data.data) throw new Error("Invalid support ticket response");
  return data.data;
}

export async function listAdminSupportTickets(
  token: string,
  params?: { status?: "all" | SupportStatus; q?: string; limit?: number; offset?: number },
): Promise<SupportTicketDTO[]> {
  const qs = new URLSearchParams();
  if (params?.status && params.status !== "all") qs.set("status", params.status);
  if (params?.q) qs.set("q", params.q);
  if (params?.limit != null) qs.set("limit", String(params.limit));
  if (params?.offset != null) qs.set("offset", String(params.offset));
  const res = await fetch(`${API_BASE}/admin/support/tickets${qs.size ? `?${qs}` : ""}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: { tickets?: SupportTicketDTO[] } } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not load support tickets");
  return data.data?.tickets ?? [];
}

export async function getAdminSupportTicket(token: string, ticketID: number): Promise<SupportThreadDTO> {
  const res = await fetch(`${API_BASE}/admin/support/tickets/${encodeURIComponent(String(ticketID))}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: SupportThreadDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not load support ticket");
  if (!data.data) throw new Error("Invalid support ticket response");
  return data.data;
}

export async function postAdminSupportMessage(
  token: string,
  ticketID: number,
  body: { body: string },
): Promise<SupportThreadDTO> {
  const res = await fetch(`${API_BASE}/admin/support/tickets/${encodeURIComponent(String(ticketID))}/messages`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: SupportThreadDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not send reply");
  if (!data.data) throw new Error("Invalid support ticket response");
  return data.data;
}

export async function patchAdminSupportStatus(
  token: string,
  ticketID: number,
  status: SupportStatus,
): Promise<SupportThreadDTO> {
  const res = await fetch(`${API_BASE}/admin/support/tickets/${encodeURIComponent(String(ticketID))}/status`, {
    method: "PATCH",
    headers: authHeaders(token),
    body: JSON.stringify({ status }),
  });
  const data = (await parseJson(res)) as { data?: SupportThreadDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not update status");
  if (!data.data) throw new Error("Invalid support ticket response");
  return data.data;
}

export async function getSupportTelegramSettings(token: string): Promise<SupportTelegramSettingsDTO> {
  const res = await fetch(`${API_BASE}/admin/support/telegram`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: SupportTelegramSettingsDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not load telegram settings");
  if (!data.data) throw new Error("Invalid telegram settings response");
  return data.data;
}

export async function patchSupportTelegramSettings(
  token: string,
  body: SupportTelegramSettingsDTO,
): Promise<SupportTelegramSettingsDTO> {
  const res = await fetch(`${API_BASE}/admin/support/telegram`, {
    method: "PATCH",
    headers: authHeaders(token),
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: SupportTelegramSettingsDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not save telegram settings");
  if (!data.data) throw new Error("Invalid telegram settings response");
  return data.data;
}

export async function testSupportTelegramSettings(token: string, text?: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/support/telegram/test`, {
    method: "POST",
    headers: authHeaders(token),
    body: JSON.stringify({ text: text ?? "" }),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as ApiErr;
    throw new Error(data.error?.message ?? "Could not send telegram test");
  }
}
