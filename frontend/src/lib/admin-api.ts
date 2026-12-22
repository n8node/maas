import type { PaymentDTO, UsageBreakdownRowDTO } from "./api";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";

async function parseJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

type ApiErr = { error?: { message?: string } };

function authHdr(token: string) {
  return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
}

export type AdminOverviewDTO = {
  users_total: number;
  paying_subscribers: number;
  mrr_usd: number;
  instances_total: number;
  agents_total: number;
  usage_tokens_30d: number;
  usage_events_30d: number;
  usage_by_memory_type: Record<string, number>;
};

export async function adminOverview(token: string): Promise<AdminOverviewDTO> {
  const res = await fetch(`${API_BASE}/admin/overview`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: AdminOverviewDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "overview failed");
  return data.data as AdminOverviewDTO;
}

export type AdminUserRowDTO = {
  id: string;
  email: string;
  role: string;
  status: string;
  created_at: string;
  plan_slug?: string;
  plan_name?: string;
  instance_count: number;
  agent_count: number;
};

export type AdminUserDetailDTO = {
  id: string;
  email: string;
  role: string;
  status: string;
  created_at: string;
  billing?: {
    tokens_remaining: number;
    plan?: unknown;
    buckets?: unknown;
  };
  payments: PaymentDTO[];
  usage_breakdown: UsageBreakdownRowDTO[];
};

export async function adminUserGet(token: string, id: string): Promise<AdminUserDetailDTO> {
  const res = await fetch(`${API_BASE}/admin/users/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: AdminUserDetailDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "user get failed");
  return data.data as AdminUserDetailDTO;
}

export async function adminUsersList(
  token: string,
  params: { q?: string; plan?: string; status?: string; limit?: number; offset?: number },
): Promise<AdminUserRowDTO[]> {
  const u = new URLSearchParams();
  if (params.q) u.set("q", params.q);
  if (params.plan) u.set("plan", params.plan);
  if (params.status) u.set("status", params.status);
  if (params.limit != null) u.set("limit", String(params.limit));
  if (params.offset != null) u.set("offset", String(params.offset));
  const res = await fetch(`${API_BASE}/admin/users?${u}`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: AdminUserRowDTO[] } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "users list failed");
  return data.data ?? [];
}

export async function adminUserPatchStatus(token: string, id: string, status: "active" | "blocked"): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/users/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: authHdr(token),
    body: JSON.stringify({ status }),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as ApiErr;
    throw new Error(data.error?.message ?? "patch failed");
  }
}

export async function adminUserSetPlan(token: string, id: string, planSlug: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/users/${encodeURIComponent(id)}/plan`, {
    method: "POST",
    headers: authHdr(token),
    body: JSON.stringify({ plan_slug: planSlug }),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as ApiErr;
    throw new Error(data.error?.message ?? "plan change failed");
  }
}

export async function adminUserGrantTokens(token: string, id: string, tokens: number, reason: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/users/${encodeURIComponent(id)}/grant-tokens`, {
    method: "POST",
    headers: authHdr(token),
    body: JSON.stringify({ tokens, reason }),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as ApiErr;
    throw new Error(data.error?.message ?? "grant failed");
  }
}

export async function adminUserSetPassword(token: string, id: string, password: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/users/${encodeURIComponent(id)}/password`, {
    method: "POST",
    headers: authHdr(token),
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as ApiErr;
    throw new Error(data.error?.message ?? "password reset failed");
  }
}

export async function adminUserDelete(token: string, id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/users/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as ApiErr;
    throw new Error(data.error?.message ?? "delete failed");
  }
}

export type ImpersonateDTO = { access_token: string; expires_in: number; user_email: string };

export async function adminImpersonate(token: string, id: string): Promise<ImpersonateDTO> {
  const res = await fetch(`${API_BASE}/admin/users/${encodeURIComponent(id)}/impersonate`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: ImpersonateDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "impersonate failed");
  const d = data.data;
  if (!d?.access_token) throw new Error("invalid impersonate response");
  return d;
}

export type AdminInstanceRowDTO = {
  id: string;
  name: string;
  memory_type: string;
  status: string;
  user_id: string;
  user_email: string;
  created_at: string;
};

export async function adminInstancesList(
  token: string,
  params: { q?: string; memory_type?: string; status?: string; limit?: number; offset?: number },
): Promise<AdminInstanceRowDTO[]> {
  const u = new URLSearchParams();
  if (params.q) u.set("q", params.q);
  if (params.memory_type) u.set("memory_type", params.memory_type);
  if (params.status) u.set("status", params.status);
  if (params.limit != null) u.set("limit", String(params.limit));
  if (params.offset != null) u.set("offset", String(params.offset));
  const res = await fetch(`${API_BASE}/admin/instances?${u}`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: AdminInstanceRowDTO[] } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "instances failed");
  return data.data ?? [];
}

export async function adminInstancePatchStatus(token: string, id: string, status: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/instances/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: authHdr(token),
    body: JSON.stringify({ status }),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as ApiErr;
    throw new Error(data.error?.message ?? "instance patch failed");
  }
}

export type AdminAgentRowDTO = {
  id: string;
  name: string;
  status: string;
  user_id: string;
  user_email: string;
  created_at: string;
  layer_count: number;
};

export async function adminAgentsList(
  token: string,
  params: { q?: string; limit?: number; offset?: number },
): Promise<AdminAgentRowDTO[]> {
  const u = new URLSearchParams();
  if (params.q) u.set("q", params.q);
  if (params.limit != null) u.set("limit", String(params.limit));
  if (params.offset != null) u.set("offset", String(params.offset));
  const res = await fetch(`${API_BASE}/admin/agents?${u}`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: AdminAgentRowDTO[] } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "agents failed");
  return data.data ?? [];
}

export type AdminFunnelDTO = {
  registered_users: number;
  users_with_instance: number;
  users_with_usage: number;
};

export async function adminAnalyticsFunnel(token: string): Promise<AdminFunnelDTO> {
  const res = await fetch(`${API_BASE}/admin/analytics/funnel`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: AdminFunnelDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "funnel failed");
  return data.data as AdminFunnelDTO;
}

export type AdminAlertDTO = {
  type: string;
  severity?: string;
  message?: string;
  user_id?: string;
  user_email?: string;
  period_end?: string;
};

export async function adminAlerts(token: string): Promise<AdminAlertDTO[]> {
  const res = await fetch(`${API_BASE}/admin/alerts`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: AdminAlertDTO[] } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "alerts failed");
  return data.data ?? [];
}

export type AdminPlatformDTO = {
  registration_blocklist: unknown;
  feature_flags: unknown;
  maintenance_message: string;
};

export async function adminPlatformGet(token: string): Promise<AdminPlatformDTO> {
  const res = await fetch(`${API_BASE}/admin/platform/settings`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: AdminPlatformDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "platform get failed");
  return data.data as AdminPlatformDTO;
}

export async function adminPlatformPatch(
  token: string,
  body: { registration_blocklist?: unknown; feature_flags?: unknown; maintenance_message?: string },
): Promise<AdminPlatformDTO> {
  const payload: Record<string, unknown> = {};
  if (body.registration_blocklist !== undefined) payload.registration_blocklist = body.registration_blocklist;
  if (body.feature_flags !== undefined) payload.feature_flags = body.feature_flags;
  if (body.maintenance_message !== undefined) payload.maintenance_message = body.maintenance_message;
  const res = await fetch(`${API_BASE}/admin/platform/settings`, {
    method: "PATCH",
    headers: authHdr(token),
    body: JSON.stringify(payload),
  });
  const data = (await parseJson(res)) as { data?: AdminPlatformDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "platform patch failed");
  return data.data as AdminPlatformDTO;
}

export type AdminS3SettingsDTO = {
  enabled: boolean;
  endpoint: string;
  bucket: string;
  region: string;
  access_key_id: string;
  has_secret: boolean;
  use_path_style: boolean;
};

export async function adminStorageS3Get(token: string): Promise<AdminS3SettingsDTO> {
  const res = await fetch(`${API_BASE}/admin/storage/s3`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: AdminS3SettingsDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "storage get failed");
  return data.data as AdminS3SettingsDTO;
}

export async function adminStorageS3Patch(
  token: string,
  body: Partial<{
    enabled: boolean;
    endpoint: string;
    bucket: string;
    region: string;
    access_key_id: string;
    secret_access_key: string;
    use_path_style: boolean;
  }>,
): Promise<AdminS3SettingsDTO> {
  const res = await fetch(`${API_BASE}/admin/storage/s3`, {
    method: "PATCH",
    headers: authHdr(token),
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: AdminS3SettingsDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "storage save failed");
  return data.data as AdminS3SettingsDTO;
}

export async function adminStorageS3Test(token: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/storage/s3/test`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "storage test failed");
}

export type AdminS3CorsHintsDTO = { allowed_origins: string[]; cors_xml: string };

export async function adminStorageS3CorsHints(token: string): Promise<AdminS3CorsHintsDTO> {
  const res = await fetch(`${API_BASE}/admin/storage/s3/cors-hints`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: AdminS3CorsHintsDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "cors hints failed");
  return data.data as AdminS3CorsHintsDTO;
}

export type AdminEmailProviderDTO = {
  id: string;
  name: string;
  host: string;
  port: number;
  has_username: boolean;
  has_password: boolean;
  encryption: "tls" | "starttls";
  from_name: string;
  from_email: string;
  reply_to_email: string;
  enabled: boolean;
  is_default: boolean;
  created_at: string;
  updated_at: string;
};

export type AdminEmailProviderInput = {
  name: string;
  host: string;
  port: number;
  username: string;
  password?: string;
  auth_enabled: boolean;
  encryption: "tls" | "starttls";
  from_name: string;
  from_email: string;
  reply_to_email?: string;
  enabled: boolean;
  is_default: boolean;
};

export async function adminEmailProvidersList(token: string): Promise<AdminEmailProviderDTO[]> {
  const res = await fetch(`${API_BASE}/admin/email/providers`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: { providers?: AdminEmailProviderDTO[] } } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not load SMTP providers");
  return data.data?.providers ?? [];
}

export async function adminEmailProviderSave(token: string, id: string | null, body: AdminEmailProviderInput): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/email/providers${id ? `/${encodeURIComponent(id)}` : ""}`, {
    method: id ? "PATCH" : "POST",
    headers: authHdr(token),
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not save SMTP provider");
}

export async function adminEmailProviderDelete(token: string, id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/email/providers/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not delete SMTP provider");
}

export type AdminEmailTestResult = { ok: boolean; message: string };

export async function adminEmailTestConnection(
  token: string,
  id: string | null,
  body: AdminEmailProviderInput,
): Promise<AdminEmailTestResult> {
  const path = id ? `/admin/email/providers/${encodeURIComponent(id)}/test-connection` : "/admin/email/providers/test-connection";
  return adminEmailTest(token, path, body);
}

export async function adminEmailSendTest(
  token: string,
  id: string | null,
  body: AdminEmailProviderInput & { test_email: string },
): Promise<AdminEmailTestResult> {
  const path = id ? `/admin/email/providers/${encodeURIComponent(id)}/test-email` : "/admin/email/providers/test-email";
  return adminEmailTest(token, path, body);
}

async function adminEmailTest(token: string, path: string, body: object): Promise<AdminEmailTestResult> {
  const res = await fetch(`${API_BASE}${path}`, { method: "POST", headers: authHdr(token), body: JSON.stringify(body) });
  const data = (await parseJson(res)) as { data?: AdminEmailTestResult } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "SMTP test request failed");
  return data.data ?? { ok: false, message: "SMTP test returned no result." };
}

export type AdminPromoDTO = {
  id: string;
  code: string;
  discount_type: string;
  discount_value: number;
  max_uses?: number;
  current_uses: number;
  applies_to: string;
  is_active: boolean;
  valid_from: string;
  valid_until?: string;
};

export async function adminPromocodesList(token: string): Promise<AdminPromoDTO[]> {
  const res = await fetch(`${API_BASE}/admin/promocodes`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: AdminPromoDTO[] } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "promos failed");
  return data.data ?? [];
}

export async function adminPromocodeCreate(
  token: string,
  body: {
    code: string;
    discount_type: string;
    discount_value: number;
    max_uses?: number | null;
    valid_until?: string | null;
    applies_to?: string;
  },
): Promise<string> {
  const res = await fetch(`${API_BASE}/admin/promocodes`, {
    method: "POST",
    headers: authHdr(token),
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: { id?: string } } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "promo create failed");
  return String(data.data?.id ?? "");
}

export async function adminPromocodeSetActive(token: string, id: string, isActive: boolean): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/promocodes/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: authHdr(token),
    body: JSON.stringify({ is_active: isActive }),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as ApiErr;
    throw new Error(data.error?.message ?? "promo patch failed");
  }
}

export async function adminListPayments(token: string, limit = 100): Promise<
  (PaymentDTO & { user_id: string })[]
> {
  const res = await fetch(`${API_BASE}/admin/payments?limit=${limit}`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: { payments?: (PaymentDTO & { user_id: string })[] } } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "payments failed");
  return data.data?.payments ?? [];
}

export type SelfEditLogRow = {
  id: string;
  instance_id: string;
  actor: string;
  action: string;
  target_kind: string;
  rationale: string;
  created_at: string;
};

export async function adminSelfEditLog(token: string, limit = 100): Promise<SelfEditLogRow[]> {
  const res = await fetch(`${API_BASE}/admin/self-edit-log?limit=${limit}`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: SelfEditLogRow[] } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "log failed");
  return data.data ?? [];
}

export type AdminWorkerQueueStatusDTO = {
  name: string;
  queued?: number;
  processing?: number;
  pending?: number;
  failed_24h?: number;
};

export type AdminWorkersStatusDTO = {
  health?: "ok" | "warning" | "error";
  queue_depth?: number;
  failed_24h?: number;
  queues?: AdminWorkerQueueStatusDTO[];
};

export async function adminWorkersStatus(token: string): Promise<AdminWorkersStatusDTO> {
  const res = await fetch(`${API_BASE}/admin/workers/status`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: AdminWorkersStatusDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "workers failed");
  return data.data ?? {};
}

export async function fetchPublicHealth(): Promise<{ status?: string; postgres?: string; version?: string }> {
  const res = await fetch("/health");
  const data = (await parseJson(res)) as Record<string, unknown>;
  return {
    status: typeof data.status === "string" ? data.status : undefined,
    postgres: typeof data.postgres === "string" ? data.postgres : undefined,
    version: typeof data.version === "string" ? data.version : undefined,
  };
}

export type AdminAuditRowDTO = {
  id: number;
  action: string;
  created_at: string;
  admin_user_id?: string;
  target_user_id?: string;
  details?: unknown;
};

export async function adminAuditList(token: string, limit = 200): Promise<AdminAuditRowDTO[]> {
  const u = new URLSearchParams();
  if (limit) u.set("limit", String(limit));
  const res = await fetch(`${API_BASE}/admin/audit-log?${u}`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: AdminAuditRowDTO[] } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "audit failed");
  return data.data ?? [];
}

export async function adminDownloadUsageCsv(token: string): Promise<Blob> {
  const res = await fetch(`${API_BASE}/admin/usage/export.csv`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const data = (await parseJson(res)) as ApiErr;
    throw new Error(data.error?.message ?? "export failed");
  }
  return res.blob();
}

export async function adminRecordManualPayment(
  token: string,
  body: {
    user_id: string;
    amount_kopecks: number;
    notes: string;
    package_id?: string | null;
    plan_id?: string | null;
  },
): Promise<string> {
  const res = await fetch(`${API_BASE}/admin/payments`, {
    method: "POST",
    headers: authHdr(token),
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: { payment_id?: string } } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "payment record failed");
  return String(data.data?.payment_id ?? "");
}

export type AdminPlatformLLMDTO = {
  enabled: boolean;
  provider: string;
  base_url: string;
  has_api_key: boolean;
  chat_model: string;
  embedding_model: string;
  extraction_model: string;
  gardener_triage_model: string;
  gardener_refactor_model: string;
  compilation_model: string;
  reflective_model: string;
  audio_model: string;
  vision_model: string;
  last_test_ok?: boolean | null;
  last_test_latency_ms?: number | null;
  last_test_at?: string | null;
  updated_at: string;
  env_openrouter_key_present?: boolean;
};

export async function adminPlatformLLMGet(token: string): Promise<AdminPlatformLLMDTO> {
  const res = await fetch(`${API_BASE}/admin/llm-platform`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: AdminPlatformLLMDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "load failed");
  return data.data as AdminPlatformLLMDTO;
}

export type AdminPlatformLLMPatch = {
  enabled?: boolean;
  provider?: string;
  base_url?: string;
  api_key?: string;
  chat_model?: string;
  embedding_model?: string;
  extraction_model?: string;
  gardener_triage_model?: string;
  gardener_refactor_model?: string;
  compilation_model?: string;
  reflective_model?: string;
  audio_model?: string;
  vision_model?: string;
};

export async function adminPlatformLLMPatch(token: string, body: AdminPlatformLLMPatch): Promise<AdminPlatformLLMDTO> {
  const res = await fetch(`${API_BASE}/admin/llm-platform`, {
    method: "PATCH",
    headers: authHdr(token),
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: AdminPlatformLLMDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "save failed");
  return data.data as AdminPlatformLLMDTO;
}

export type AdminPlatformLLMTestResult = {
  ok: boolean;
  latency_ms: number;
  status_code?: number;
  message: string;
  checked_at?: string;
};

export async function adminPlatformLLMTest(
  token: string,
  body?: { base_url?: string; api_key?: string },
): Promise<AdminPlatformLLMTestResult> {
  const res = await fetch(`${API_BASE}/admin/llm-platform/test`, {
    method: "POST",
    headers: authHdr(token),
    body: JSON.stringify(body ?? {}),
  });
  const data = (await parseJson(res)) as { data?: Record<string, unknown> } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "test failed");
  const d = data.data ?? {};
  return {
    ok: d.ok === true,
    latency_ms: typeof d.latency_ms === "number" ? d.latency_ms : 0,
    status_code: typeof d.status_code === "number" ? d.status_code : undefined,
    message: typeof d.message === "string" ? d.message : "unknown",
    checked_at: typeof d.checked_at === "string" ? d.checked_at : undefined,
  };
}

export async function adminPlatformLLMModels(token: string): Promise<string[]> {
  const res = await fetch(`${API_BASE}/admin/llm-platform/models`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as { data?: { models?: string[] } } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "models list failed");
  return data.data?.models ?? [];
}

export type AdminHelpMatchType = "exact" | "template" | "prefix" | "global";
export type AdminHelpAudience = "user" | "superadmin" | "both";
export type AdminHelpStatus = "draft" | "published" | "archived";

export type AdminHelpArticleListRowDTO = {
  id: string;
  slug: string;
  title: string;
  locale: string;
  status: AdminHelpStatus;
  assignments_count: number;
  updated_at: string;
};

export type AdminHelpArticleDTO = {
  id: string;
  slug: string;
  title: string;
  locale: string;
  status: AdminHelpStatus;
  content_html: string;
  created_at: string;
  updated_at: string;
};

export type AdminHelpAssignmentDTO = {
  id: string;
  article_id: string;
  match_type: AdminHelpMatchType;
  route_pattern: string;
  audience: AdminHelpAudience;
  priority: number;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

export type AdminHelpResolveDTO = {
  found: boolean;
  path: string;
  article_id?: string;
  title?: string;
  slug?: string;
  locale?: string;
  status?: AdminHelpStatus;
  assignment?: {
    id: string;
    match_type: AdminHelpMatchType;
    route_pattern: string;
    audience: AdminHelpAudience;
    priority: number;
  };
};

export async function adminHelpListArticles(
  token: string,
  params?: { q?: string; locale?: string; status?: string },
): Promise<AdminHelpArticleListRowDTO[]> {
  const qs = new URLSearchParams();
  if (params?.q) qs.set("q", params.q);
  if (params?.locale) qs.set("locale", params.locale);
  if (params?.status) qs.set("status", params.status);
  const res = await fetch(`${API_BASE}/admin/help/articles${qs.size ? `?${qs.toString()}` : ""}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: AdminHelpArticleListRowDTO[] } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "help articles failed");
  return data.data ?? [];
}

export async function adminHelpCreateArticle(
  token: string,
  body: { slug: string; title: string; locale: string; status: AdminHelpStatus; content_html: string },
): Promise<string> {
  const res = await fetch(`${API_BASE}/admin/help/articles`, {
    method: "POST",
    headers: authHdr(token),
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: { id?: string } } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "create article failed");
  return String(data.data?.id ?? "");
}

export async function adminHelpGetArticle(token: string, id: string): Promise<AdminHelpArticleDTO> {
  const res = await fetch(`${API_BASE}/admin/help/articles/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: AdminHelpArticleDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "load article failed");
  return data.data as AdminHelpArticleDTO;
}

export async function adminHelpPatchArticle(
  token: string,
  id: string,
  body: Partial<{ slug: string; title: string; locale: string; status: AdminHelpStatus; content_html: string }>,
): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/help/articles/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: authHdr(token),
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as ApiErr;
    throw new Error(data.error?.message ?? "save article failed");
  }
}

export async function adminHelpDeleteArticle(token: string, id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/help/articles/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as ApiErr;
    throw new Error(data.error?.message ?? "delete article failed");
  }
}

export async function adminHelpListAssignments(token: string, articleID: string): Promise<AdminHelpAssignmentDTO[]> {
  const res = await fetch(`${API_BASE}/admin/help/articles/${encodeURIComponent(articleID)}/assignments`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: AdminHelpAssignmentDTO[] } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "load assignments failed");
  return data.data ?? [];
}

export async function adminHelpCreateAssignment(
  token: string,
  articleID: string,
  body: {
    match_type: AdminHelpMatchType;
    route_pattern: string;
    audience: AdminHelpAudience;
    priority: number;
    enabled: boolean;
  },
): Promise<string> {
  const res = await fetch(`${API_BASE}/admin/help/articles/${encodeURIComponent(articleID)}/assignments`, {
    method: "POST",
    headers: authHdr(token),
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: { id?: string } } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "create assignment failed");
  return String(data.data?.id ?? "");
}

export async function adminHelpPatchAssignment(
  token: string,
  assignmentID: string,
  body: Partial<{
    match_type: AdminHelpMatchType;
    route_pattern: string;
    audience: AdminHelpAudience;
    priority: number;
    enabled: boolean;
  }>,
): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/help/assignments/${encodeURIComponent(assignmentID)}`, {
    method: "PATCH",
    headers: authHdr(token),
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as ApiErr;
    throw new Error(data.error?.message ?? "save assignment failed");
  }
}

export async function adminHelpDeleteAssignment(token: string, assignmentID: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/help/assignments/${encodeURIComponent(assignmentID)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as ApiErr;
    throw new Error(data.error?.message ?? "delete assignment failed");
  }
}

export async function adminHelpResolve(
  token: string,
  body: { path: string; audience: "user" | "superadmin"; locale: string; include_drafts?: boolean },
): Promise<AdminHelpResolveDTO> {
  const res = await fetch(`${API_BASE}/admin/help/resolve`, {
    method: "POST",
    headers: authHdr(token),
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: AdminHelpResolveDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "resolve failed");
  return (data.data ?? { found: false, path: body.path }) as AdminHelpResolveDTO;
}

export type AdminHelpAssetUploadDTO = {
  id: string;
  url: string;
  mime_type: string;
  byte_size: number;
};

export async function adminHelpUploadAsset(token: string, file: File): Promise<AdminHelpAssetUploadDTO> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch(`${API_BASE}/admin/help/assets`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: fd,
  });
  const data = (await parseJson(res)) as { data?: AdminHelpAssetUploadDTO } & ApiErr;
  if (!res.ok) throw new Error(data.error?.message ?? "upload failed");
  return data.data as AdminHelpAssetUploadDTO;
}
