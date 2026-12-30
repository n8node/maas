const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";
export const REGISTRATION_VERIFICATION_NOTICE_KEY = "mnemoniqa_registration_verification_notice";

const NEXT_BASE_PATH = "/dashboard";

function appPathname(): string {
  if (typeof window === "undefined") return "/";
  const pathname = window.location.pathname;
  if (pathname === NEXT_BASE_PATH) return "/";
  return pathname.startsWith(`${NEXT_BASE_PATH}/`) ? pathname.slice(NEXT_BASE_PATH.length) : pathname;
}

function workspaceOrganizationID(): string | null {
  const match = appPathname().match(/^\/organizations\/([^/]+)(?:\/|$)/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

function scopedInstanceInit(init?: RequestInit): RequestInit | undefined {
  const organizationID = workspaceOrganizationID();
  if (!organizationID) return init;
  const headers = new Headers(init?.headers);
  headers.set("X-Organization-ID", organizationID);
  return { ...init, headers };
}

function scopedWorkspaceInit(init?: RequestInit): RequestInit | undefined {
  const organizationID = workspaceOrganizationID();
  if (!organizationID) return init;
  const headers = new Headers(init?.headers);
  headers.set("X-Organization-ID", organizationID);
  return { ...init, headers };
}

function scopedAgentsInit(init?: RequestInit): RequestInit | undefined {
  const organizationID = workspaceOrganizationID();
  if (!organizationID) return init;
  const headers = new Headers(init?.headers);
  headers.set("X-Organization-ID", organizationID);
  return { ...init, headers };
}

function scopedFilesInit(init?: RequestInit): RequestInit | undefined {
  const organizationID = workspaceOrganizationID();
  if (!organizationID) return init;
  const headers = new Headers(init?.headers);
  headers.set("X-Organization-ID", organizationID);
  return { ...init, headers };
}

// Apply the active workspace to every shared Instances API operation, including
// nested memory panels and requests using XMLHttpRequest for upload progress.
const fetch: typeof globalThis.fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  if (url.startsWith(`${API_BASE}/instances`)) return globalThis.fetch(input, scopedInstanceInit(init));
  if (url.startsWith(`${API_BASE}/api-keys`) || url.startsWith(`${API_BASE}/llm/`) || url.startsWith(`${API_BASE}/user/llm-settings`)) return globalThis.fetch(input, scopedWorkspaceInit(init));
  if (url.startsWith(`${API_BASE}/billing/`) || url.startsWith(`${API_BASE}/mcp-connect/`) || url.startsWith(`${API_BASE}/webhooks`)) return globalThis.fetch(input, scopedWorkspaceInit(init));
  if (url.startsWith(`${API_BASE}/llm/`) || url.startsWith(`${API_BASE}/user/llm-settings`)) return globalThis.fetch(input, scopedWorkspaceInit(init));
  if (url.startsWith(`${API_BASE}/files`) && (url.length === `${API_BASE}/files`.length || url[`${API_BASE}/files`.length] === "/" || url[`${API_BASE}/files`.length] === "?")) {
    return globalThis.fetch(input, scopedFilesInit(init));
  }
  if (url.startsWith(`${API_BASE}/agents/`) || url === `${API_BASE}/agents`) return globalThis.fetch(input, scopedAgentsInit(init));
  if (url.startsWith(`${API_BASE}/snapshots/`)) return globalThis.fetch(input, scopedAgentsInit(init));
  return globalThis.fetch(input, init);
};

export function instanceWorkspacePath(suffix = ""): string {
  const organizationID = workspaceOrganizationID();
  return organizationID ? `/organizations/${encodeURIComponent(organizationID)}/instances${suffix}` : `/instances${suffix}`;
}

export type ApiEnvelope<T> = { data: T };
export type ApiErrBody = { error: { code: string; message: string } };

async function parseJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

export async function loginRequest(email: string, password: string): Promise<string> {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = (await parseJson(res)) as ApiEnvelope<{ access_token: string }> & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Login failed");
  }
  return data.data.access_token;
}

export async function registerRequest(email: string, password: string): Promise<{ accessToken: string; verificationNotice?: string }> {
  const res = await fetch(`${API_BASE}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = (await parseJson(res)) as ApiEnvelope<{ access_token: string; verification_notice?: string }> & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Registration failed");
  }
  return { accessToken: data.data.access_token, verificationNotice: data.data.verification_notice };
}

export type MeUser = { id: string; email: string; role: string; email_verified: boolean };

export async function meRequest(token: string): Promise<MeUser> {
  const res = await fetch(`${API_BASE}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: { user?: unknown } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Session expired");
  }
  const u = data.data?.user;
  if (!u || typeof u !== "object") {
    throw new Error("Invalid session");
  }
  const o = u as Record<string, unknown>;
  return {
    id: String(o.id ?? ""),
    email: typeof o.email === "string" ? o.email : "",
    role: typeof o.role === "string" ? o.role : "user",
    email_verified: Boolean(o.email_verified),
  };
}

export async function requestEmailVerification(token: string): Promise<void> {
  const res = await fetch(`${API_BASE}/auth/email-verification/request`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as Partial<ApiErrBody>;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not send verification email");
}

export async function confirmEmailVerification(token: string): Promise<void> {
  const res = await fetch(`${API_BASE}/auth/email-verification/confirm`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
  const data = (await parseJson(res)) as Partial<ApiErrBody>;
  if (!res.ok) throw new Error(data.error?.message ?? "Could not verify email address");
}

export type SubscriptionDTO = {
  id: string;
  status: string;
  current_period_start: string;
  current_period_end: string;
  cancel_at_period_end: boolean;
};

export type PlanDTO = {
  id: string;
  name: string;
  slug: string;
  price_monthly_usd: number;
  price_yearly_usd: number;
  max_instances: number;
  max_agents: number;
  api_requests_per_day: number;
  monthly_tokens: number;
  max_storage_mb: number;
  allowed_memory_types: string[];
  gardener_enabled: boolean;
  reflective_enabled: boolean;
  bi_temporal_enabled: boolean;
  custom_models: boolean;
  priority_workers: boolean;
  personal_proxy_enabled: boolean;
  support_level: string;
  organizations_enabled: boolean;
  max_organizations: number;
  max_members_per_organization: number;
  is_public: boolean;
  is_archived: boolean;
  sort_order: number;
};

export type BucketDTO = {
  id: string;
  bucket_type: string;
  tokens_total: number;
  tokens_used: number;
  tokens_remaining: number;
  expires_at?: string | null;
};

export type PaymentDTO = {
  id: string;
  type: string;
  amount_kopecks: number;
  currency: string;
  status: string;
  created_at: string;
  completed_at?: string | null;
  notes?: string | null;
};

export type UsageBreakdownRowDTO = {
  memory_type: string;
  operation: string;
  tokens: number;
  events: number;
  actor_id?: string;
  actor_email?: string;
};

export type UsageRecentActivityRowDTO = {
  id: number;
  operation: string;
  memory_type: string;
  tokens: number;
  created_at: string;
  instance_id?: string;
  instance_name?: string;
  actor_id?: string;
  actor_email?: string;
};

export type BillingMeData = {
  tokens_remaining: number;
  storage_used_bytes: number;
  storage_limit_bytes?: number;
  storage_used_pct?: number;
  storage_files?: number;
  plan?: PlanDTO;
  subscription?: SubscriptionDTO;
  buckets: BucketDTO[];
  payments: PaymentDTO[];
  usage_breakdown_recent?: {
    days: number;
    since: string;
    rows: UsageBreakdownRowDTO[];
  };
  recent_activity?: {
    days: number;
    since: string;
    rows: UsageRecentActivityRowDTO[];
  };
};

export type OrganizationBillingAdminDTO = {
  organization_id: string;
  organization_name: string;
  status: string;
  owner_id?: string;
  owner_email: string;
  member_count: number;
  active_instances: number;
  storage_files: number;
  summary: Pick<BillingMeData, "tokens_remaining" | "storage_used_bytes" | "buckets" | "plan" | "subscription">;
  payments?: PaymentDTO[] | null;
  usage?: UsageRecentActivityRowDTO[] | null;
};

export async function billingMeRequest(token: string): Promise<BillingMeData> {
  const res = await fetch(`${API_BASE}/billing/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: BillingMeData } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load billing");
  }
  return data.data;
}

export type UserLLMSettingsDTO = {
  mode: string;
  provider: string;
  base_url: string;
  chat_model: string;
  embedding_model: string;
  extraction_model: string;
  /** Phase 0 triage — prefer a smaller/faster model to reduce cost. */
  gardener_triage_model?: string;
  /** Phase 1 refactor — capable model for merge/refine. */
  gardener_refactor_model?: string;
  /** @deprecated Same as refactor; kept for older API responses. */
  gardener_model?: string;
  compilation_model: string;
  reflective_model: string;
  audio_model: string;
  vision_model: string;
  fallback_to_platform: boolean;
  alert_on_provider_error: boolean;
  has_api_key: boolean;
  secrets_key_present: boolean;
  /** True when USER_LLM_SECRETS_KEY is set; false when only JWT-derived encryption is used. */
  secrets_key_dedicated?: boolean;
  last_test_ok?: boolean | null;
  last_test_latency_ms?: number | null;
  last_test_at?: string;
  updated_at: string;
};

export async function getUserLLMSettings(token: string): Promise<UserLLMSettingsDTO> {
  const res = await fetch(`${API_BASE}/user/llm-settings`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: UserLLMSettingsDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load LLM settings");
  }
  return data.data;
}

export type PatchUserLLMInput = {
  mode: "platform" | "byok" | "registry";
  provider?: string;
  base_url?: string;
  chat_model?: string;
  embedding_model?: string;
  extraction_model?: string;
  gardener_triage_model?: string;
  gardener_refactor_model?: string;
  /** @deprecated Use gardener_refactor_model */
  gardener_model?: string;
  compilation_model?: string;
  reflective_model?: string;
  audio_model?: string;
  vision_model?: string;
  fallback_to_platform?: boolean;
  alert_on_provider_error?: boolean;
  api_key?: string;
};

export async function patchUserLLMSettings(token: string, body: PatchUserLLMInput): Promise<UserLLMSettingsDTO> {
  const res = await fetch(`${API_BASE}/user/llm-settings`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data: UserLLMSettingsDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not save LLM settings");
  }
  return data.data;
}

export type UserLLMConnectionTestResult = {
  ok: boolean;
  latency_ms: number;
  status_code?: number;
  message: string;
  checked_at?: string;
};

export async function testUserLLMSettingsConnection(
  token: string,
  body: { base_url?: string; api_key?: string },
): Promise<UserLLMConnectionTestResult> {
  const res = await fetch(`${API_BASE}/user/llm-settings/test`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: Record<string, unknown> } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not test provider connection");
  }
  const d = data.data ?? {};
  return {
    ok: d.ok === true,
    latency_ms: typeof d.latency_ms === "number" ? d.latency_ms : 0,
    status_code: typeof d.status_code === "number" ? d.status_code : undefined,
    message: typeof d.message === "string" ? d.message : "unknown",
    checked_at: typeof d.checked_at === "string" ? d.checked_at : undefined,
  };
}

export async function listUserLLMModels(token: string): Promise<string[]> {
  const res = await fetch(`${API_BASE}/user/llm-settings/models`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: { models?: string[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not list models");
  }
  return data.data?.models ?? [];
}

export async function listPlans(): Promise<PlanDTO[]> {
  const res = await fetch(`${API_BASE}/plans`);
  const data = (await parseJson(res)) as { data: { plans: PlanDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load plans");
  }
  return data.data.plans.filter((p) => p.is_public && !p.is_archived);
}

export type TokenPackageDTO = {
  id: string;
  name: string;
  tokens: number;
  price_usd: number;
  sort_order: number;
};

export async function listTokenPackages(): Promise<TokenPackageDTO[]> {
  const res = await fetch(`${API_BASE}/token-packages`);
  const data = (await parseJson(res)) as { data: { packages: TokenPackageDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load packages");
  }
  return data.data.packages;
}

export async function subscribePlan(token: string, planSlug: string): Promise<void> {
  const res = await fetch(`${API_BASE}/billing/subscribe`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ plan_slug: planSlug }),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not change plan");
  }
}

export async function cancelSubscription(token: string, cancelAtPeriodEnd: boolean): Promise<void> {
  const res = await fetch(`${API_BASE}/billing/cancel`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ cancel_at_period_end: cancelAtPeriodEnd }),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not cancel subscription");
  }
}

export type PlanUpsertPayload = {
  name: string;
  slug: string;
  price_monthly_usd: number;
  price_yearly_usd: number;
  max_instances: number;
  max_agents: number;
  api_requests_per_day: number;
  monthly_tokens: number;
  max_storage_mb: number;
  allowed_memory_types: string[];
  gardener_enabled: boolean;
  organizations_enabled: boolean;
  max_organizations: number;
  max_members_per_organization: number;
  personal_proxy_enabled: boolean;
  sort_order: number;
  is_public: boolean;
  is_archived: boolean;
};

export type OrganizationDTO = {
  id: string;
  name: string;
  description: string;
  website: string;
  role: "owner" | "admin" | "member" | string;
  status: string;
  member_count: number;
  resource_counts?: { instances: number; agents: number; files: number };
  max_members_per_organization: number;
  plan_name?: string;
  created_by?: string;
  created_at: string;
  updated_at: string;
};

export type OrganizationMemberDTO = {
  user_id: string;
  email: string;
  role: string;
  created_at: string;
};

export type OrganizationInvitationDTO = {
  id: string;
  organization_id: string;
  organization_name?: string;
  email: string;
  role: string;
  status: string;
  invited_by?: string;
  created_at: string;
  expires_at: string;
  resend_count: number;
};

export type OrganizationAdminDetailsDTO = {
  organization: OrganizationDTO;
  owner_email: string;
  owner_id: string | null;
  member_count: number;
  pending_invitation_count: number;
  resource_counts: { instances: number; agents: number; files: number };
  plan_name: string | null;
  organizations_enabled: boolean;
  max_organizations: number;
  max_members_per_organization: number;
  invitation_expiry_days: number;
  members: OrganizationMemberDTO[];
  invitations: OrganizationInvitationDTO[];
};

export type OrganizationAccessDTO = {
  organizations: OrganizationDTO[];
  can_create: boolean;
  max_organizations: number;
  created_organizations: number;
};

async function organizationRequest<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}/organizations${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const data = (await parseJson(res)) as ApiEnvelope<T> & Partial<ApiErrBody>;
  if (!res.ok) throw new Error(data.error?.message ?? "Organization request failed");
  return data.data;
}

export async function organizationsList(token: string): Promise<OrganizationAccessDTO> {
  return organizationRequest(token, "/");
}

export async function organizationCreate(token: string, name: string, description = ""): Promise<OrganizationDTO> {
  const result = await organizationRequest<{ organization: OrganizationDTO }>(token, "/", {
    method: "POST",
    body: JSON.stringify({ name, description }),
  });
  return result.organization;
}

export async function organizationGet(token: string, id: string): Promise<OrganizationDTO> {
  const result = await organizationRequest<{ organization: OrganizationDTO }>(token, `/${encodeURIComponent(id)}`);
  return result.organization;
}

export async function organizationUpdate(token: string, id: string, settings: Pick<OrganizationDTO, "name" | "description" | "website">): Promise<OrganizationDTO> {
  const result = await organizationRequest<{ organization: OrganizationDTO }>(token, `/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(settings),
  });
  return result.organization;
}

export async function organizationArchive(token: string, id: string): Promise<void> {
  await organizationRequest<unknown>(token, `/${encodeURIComponent(id)}/archive`, { method: "POST" });
}

export async function organizationMembers(token: string, id: string): Promise<OrganizationMemberDTO[]> {
  const result = await organizationRequest<{ members: OrganizationMemberDTO[] }>(token, `/${encodeURIComponent(id)}/members`);
  return result.members;
}

export async function organizationInvitations(token: string, id: string): Promise<OrganizationInvitationDTO[]> {
  const result = await organizationRequest<{ invitations: OrganizationInvitationDTO[] }>(token, `/${encodeURIComponent(id)}/invitations`);
  return result.invitations;
}

export async function organizationCreateInvitation(token: string, id: string, email: string, role: "admin" | "member" = "member"): Promise<{ invitation: OrganizationInvitationDTO }> {
  return organizationRequest(token, `/${encodeURIComponent(id)}/invitations`, {
    method: "POST",
    body: JSON.stringify({ email, role }),
  });
}

export async function organizationResendInvitation(token: string, id: string, invitationId: string): Promise<void> {
  await organizationRequest<unknown>(token, `/${encodeURIComponent(id)}/invitations/${encodeURIComponent(invitationId)}/resend`, { method: "POST" });
}

export async function organizationRevokeInvitation(token: string, id: string, invitationId: string): Promise<void> {
  await organizationRequest<unknown>(token, `/${encodeURIComponent(id)}/invitations/${encodeURIComponent(invitationId)}`, { method: "DELETE" });
}

export async function organizationAcceptInvitation(token: string, invitationToken: string): Promise<string> {
  const result = await organizationRequest<{ organization_id: string }>(token, "/invitations/accept", {
    method: "POST",
    body: JSON.stringify({ token: invitationToken }),
  });
  return result.organization_id;
}

export async function organizationDeclineInvitation(token: string, invitationToken: string): Promise<void> {
  await organizationRequest<unknown>(token, "/invitations/decline", { method: "POST", body: JSON.stringify({ token: invitationToken }) });
}

export async function organizationIncomingInvitations(token: string): Promise<OrganizationInvitationDTO[]> {
  const result = await organizationRequest<{ invitations: OrganizationInvitationDTO[] }>(token, "/invitations/incoming");
  return result.invitations;
}

export async function organizationUpdateMemberRole(token: string, id: string, userId: string, role: "admin" | "member"): Promise<void> {
  await organizationRequest<unknown>(token, `/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { method: "PATCH", body: JSON.stringify({ role }) });
}

export async function organizationRemoveMember(token: string, id: string, userId: string): Promise<void> {
  await organizationRequest<unknown>(token, `/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { method: "DELETE" });
}

export async function organizationLeave(token: string, id: string): Promise<void> {
  await organizationRequest<unknown>(token, `/${encodeURIComponent(id)}/leave`, { method: "POST" });
}

export async function organizationInvitationExpiry(token: string, id: string): Promise<number> {
  const result = await organizationRequest<{ days: number }>(token, `/${encodeURIComponent(id)}/invitation-expiry`);
  return result.days;
}

export async function organizationSetInvitationExpiry(token: string, id: string, days: number): Promise<void> {
  await organizationRequest<unknown>(token, `/${encodeURIComponent(id)}/invitation-expiry`, { method: "PUT", body: JSON.stringify({ days }) });
}

export type AdminOrganizationDTO = Pick<OrganizationDTO, "id" | "name" | "status" | "role" | "member_count" | "created_at" | "updated_at">;

export async function adminOrganizationDetails(token: string, id: string): Promise<OrganizationAdminDetailsDTO> {
  const res = await fetch(`${API_BASE}/admin/organizations/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as ApiEnvelope<OrganizationAdminDetailsDTO> & Partial<ApiErrBody>;
  if (!res.ok) throw new Error(data.error?.message ?? "Failed to load organization details");
  return data.data;
}

export async function adminOrganizationBilling(token: string, id: string): Promise<OrganizationBillingAdminDTO> {
  const res = await fetch(`${API_BASE}/admin/organizations/${encodeURIComponent(id)}/billing`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as ApiEnvelope<OrganizationBillingAdminDTO> & Partial<ApiErrBody>;
  if (!res.ok) throw new Error(data.error?.message ?? "Failed to load organization billing");
  return data.data;
}

export async function adminOrganizationSetPlan(token: string, id: string, planSlug: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/organizations/${encodeURIComponent(id)}/plan`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ plan_slug: planSlug }),
  });
  const data = (await parseJson(res)) as Partial<ApiErrBody>;
  if (!res.ok) throw new Error(data.error?.message ?? "Failed to assign organization plan");
}

export async function adminOrganizationGrantTokens(token: string, id: string, tokens: number, reason: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/organizations/${encodeURIComponent(id)}/grant-tokens`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ tokens, reason }),
  });
  const data = (await parseJson(res)) as Partial<ApiErrBody>;
  if (!res.ok) throw new Error(data.error?.message ?? "Failed to grant organization tokens");
}

export async function adminOrganizations(token: string, params: { q?: string; limit?: number; offset?: number } = {}): Promise<{ organizations: AdminOrganizationDTO[]; total: number }> {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.limit) query.set("limit", String(params.limit));
  if (params.offset) query.set("offset", String(params.offset));
  const res = await fetch(`${API_BASE}/admin/organizations?${query}`, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await parseJson(res)) as ApiEnvelope<{ organizations: AdminOrganizationDTO[]; total: number }> & Partial<ApiErrBody>;
  if (!res.ok) throw new Error(data.error?.message ?? "Failed to load organizations");
  return data.data;
}

export async function adminOrganizationSetStatus(token: string, id: string, status: string): Promise<{ id: string; status: string }> {
  const res = await fetch(`${API_BASE}/admin/organizations/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  const data = (await parseJson(res)) as ApiEnvelope<{ id: string; status: string }> & Partial<ApiErrBody>;
  if (!res.ok) throw new Error(data.error?.message ?? "Failed to update organization");
  return data.data;
}

export async function adminOrganizationRename(token: string, id: string, name: string): Promise<{ id: string; name: string }> {
  const res = await fetch(`${API_BASE}/admin/organizations/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  const data = (await parseJson(res)) as ApiEnvelope<{ id: string; name: string }> & Partial<ApiErrBody>;
  if (!res.ok) throw new Error(data.error?.message ?? "Failed to rename organization");
  return data.data;
}

export async function adminListPlans(token: string): Promise<PlanDTO[]> {
  const res = await fetch(`${API_BASE}/admin/plans`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: { plans: PlanDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load plans");
  }
  return data.data.plans;
}

export async function adminCreatePlan(token: string, body: PlanUpsertPayload): Promise<string> {
  const res = await fetch(`${API_BASE}/admin/plans`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data: { id: string } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not create plan");
  }
  return data.data.id;
}

export async function adminUpdatePlan(token: string, id: string, body: PlanUpsertPayload): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/plans/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not update plan");
  }
}

export async function adminDeletePlan(token: string, id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/plans/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not delete plan");
  }
}

export type AdminPackageDTO = {
  id: string;
  name: string;
  tokens: number;
  price_usd: number;
  is_active: boolean;
  sort_order: number;
  created_at: string;
};

export type PackageUpsertPayload = {
  name: string;
  tokens: number;
  price_usd: number;
  sort_order: number;
  is_active: boolean;
};

export async function adminListPackages(token: string): Promise<AdminPackageDTO[]> {
  const res = await fetch(`${API_BASE}/admin/packages`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: { packages?: AdminPackageDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load packages");
  }
  return data.data?.packages ?? [];
}

export async function adminCreatePackage(token: string, body: PackageUpsertPayload): Promise<string> {
  const res = await fetch(`${API_BASE}/admin/packages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: { id?: string } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not create package");
  }
  return String(data.data?.id ?? "");
}

export async function adminUpdatePackage(token: string, id: string, body: PackageUpsertPayload): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/packages/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not update package");
  }
}

export type AdminGraphIngestPromptDTO = {
  system_prompt: string;
  default_system_prompt: string;
};

export async function adminGetGraphIngestSystemPrompt(token: string): Promise<AdminGraphIngestPromptDTO> {
  const res = await fetch(`${API_BASE}/admin/llm/graph-ingest-system-prompt`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as {
    data?: { system_prompt?: string; default_system_prompt?: string };
  } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load graph ingest prompt");
  }
  return {
    system_prompt: typeof data.data?.system_prompt === "string" ? data.data.system_prompt : "",
    default_system_prompt:
      typeof data.data?.default_system_prompt === "string" ? data.data.default_system_prompt : "",
  };
}

export async function adminPatchGraphIngestSystemPrompt(token: string, systemPrompt: string): Promise<string> {
  const res = await fetch(`${API_BASE}/admin/llm/graph-ingest-system-prompt`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ system_prompt: systemPrompt }),
  });
  const data = (await parseJson(res)) as { data?: { system_prompt?: string } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not save graph ingest prompt");
  }
  return typeof data.data?.system_prompt === "string" ? data.data.system_prompt : systemPrompt;
}

/** Read-only platform graph ingest prompt (any authenticated dashboard user). */
export type PlatformGraphExtractPromptDTO = AdminGraphIngestPromptDTO;

export async function getPlatformGraphExtractSystemPrompt(token: string): Promise<PlatformGraphExtractPromptDTO> {
  const res = await fetch(`${API_BASE}/platform/graph-extract-system-prompt`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as {
    data?: { system_prompt?: string; default_system_prompt?: string };
  } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load platform graph extract prompt");
  }
  return {
    system_prompt: typeof data.data?.system_prompt === "string" ? data.data.system_prompt : "",
    default_system_prompt:
      typeof data.data?.default_system_prompt === "string" ? data.data.default_system_prompt : "",
  };
}

export type ApiKeyDTO = {
  id: string;
  name: string;
  key_prefix: string;
  permissions?: string[];
  created_at: string;
  last_used_at?: string;
  created_by?: string;
};

export async function listApiKeys(token: string, organizationID?: string | null): Promise<ApiKeyDTO[]> {
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (organizationID) headers.set("X-Organization-ID", organizationID);
  const res = await fetch(`${API_BASE}/api-keys`, { headers });
  const data = (await parseJson(res)) as { data?: { api_keys?: ApiKeyDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load API keys");
  }
  return data.data?.api_keys ?? [];
}

export type CreatedApiKeyDTO = {
  id: string;
  name: string;
  key: string;
  key_prefix: string;
  permissions?: string[];
  created_at: string;
};

export async function createApiKey(token: string, name: string, organizationID?: string | null, permissions?: string[]): Promise<CreatedApiKeyDTO> {
  const headers = new Headers({
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  });
  if (organizationID) headers.set("X-Organization-ID", organizationID);
  const res = await fetch(`${API_BASE}/api-keys`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name, ...(permissions ? { permissions } : {}) }),
  });
  const data = (await parseJson(res)) as { data?: { api_key?: CreatedApiKeyDTO } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not create key");
  }
  const k = data.data?.api_key;
  if (!k?.key) {
    throw new Error("Invalid key response");
  }
  return k;
}

export async function renameApiKey(token: string, id: string, name: string | undefined, organizationID?: string | null, permissions?: string[]): Promise<void> {
  const headers = new Headers({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
  if (organizationID) headers.set("X-Organization-ID", organizationID);
  const res = await fetch(`${API_BASE}/api-keys/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ ...(name !== undefined ? { name } : {}), ...(permissions ? { permissions } : {}) }),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not update API key");
  }
}

export async function deleteApiKey(token: string, id: string, organizationID?: string | null): Promise<void> {
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (organizationID) headers.set("X-Organization-ID", organizationID);
  const res = await fetch(`${API_BASE}/api-keys/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers,
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not revoke key");
  }
}

export async function purchaseTokenPackage(token: string, packageId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/billing/purchase-package`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ package_id: packageId }),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not purchase package");
  }
}

export type AgentLayerDTO = {
  instance_id: string;
  memory_type: string;
  name: string;
  role: string;
  priority: number;
  enabled: boolean;
};

export type AgentDTO = {
  id: string;
  name: string;
  description: string;
  config: Record<string, unknown>;
  status: string;
  created_at: string;
  updated_at: string;
  owner_type?: "user" | "organization";
  owner_id?: string;
  layers?: AgentLayerDTO[];
};

export type AgentWorkspaceDTO = {
  type: "user" | "organization";
  id: string;
  role: string;
  can_manage: boolean;
  can_create: boolean;
  billing_available?: boolean;
  plan_name?: string;
  plan_slug?: string;
  plan?: Pick<PlanDTO, "name" | "slug" | "max_agents" | "max_instances" | "allowed_memory_types" | "reflective_enabled">;
  queries_last_24h?: number;
};

let lastAgentWorkspace: AgentWorkspaceDTO | null = null;

export function getLastAgentWorkspace(): AgentWorkspaceDTO | null {
  return lastAgentWorkspace;
}

export function agentWorkspacePath(suffix = ""): string {
  const organizationID = workspaceOrganizationID();
  return organizationID ? `/organizations/${encodeURIComponent(organizationID)}/agents${suffix}` : `/agents${suffix}`;
}

export function agentWorkspaceState(): AgentWorkspaceDTO | null {
  return lastAgentWorkspace;
}

export type AgentHealthLayerDTO = {
  instance_id: string;
  memory_type: string;
  role: string;
  enabled: boolean;
  priority: number;
  name: string;
  ok: boolean;
  score?: number;
  error?: string;
  detail?: Record<string, unknown>;
};

export type AgentHealthDTO = {
  agent_id: string;
  summary: string;
  layers: AgentHealthLayerDTO[];
  queries_last_24h: number;
  queries_last_7d: number;
};

function normalizeAgentHealth(raw: unknown): AgentHealthDTO | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const agentId = String(o.agent_id ?? "");
  const summary = String(o.summary ?? "");
  const layersRaw = o.layers;
  const layers: AgentHealthLayerDTO[] = Array.isArray(layersRaw)
    ? (layersRaw as unknown[]).map((row) => {
        const r = row as Record<string, unknown>;
        let detail: Record<string, unknown> | undefined;
        if (r.detail != null && typeof r.detail === "object" && !Array.isArray(r.detail)) {
          detail = r.detail as Record<string, unknown>;
        }
        const sc = r.score;
        return {
          instance_id: String(r.instance_id ?? ""),
          memory_type: String(r.memory_type ?? ""),
          role: String(r.role ?? ""),
          enabled: Boolean(r.enabled),
          priority: typeof r.priority === "number" ? r.priority : Number(r.priority) || 0,
          name: String(r.name ?? ""),
          ok: Boolean(r.ok),
          score: typeof sc === "number" ? sc : undefined,
          error: typeof r.error === "string" && r.error ? r.error : undefined,
          detail,
        };
      })
    : [];
  const q24 = o.queries_last_24h;
  const q7 = o.queries_last_7d;
  return {
    agent_id: agentId,
    summary,
    layers,
    queries_last_24h: typeof q24 === "number" ? q24 : Number(q24) || 0,
    queries_last_7d: typeof q7 === "number" ? q7 : Number(q7) || 0,
  };
}

export async function getAgentHealth(token: string, agentId: string): Promise<AgentHealthDTO | null> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/health`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load agent health");
  }
  return normalizeAgentHealth(data.data);
}

export async function listAgents(token: string): Promise<AgentDTO[]> {
  const res = await fetch(`${API_BASE}/agents`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: { agents?: AgentDTO[]; workspace?: AgentWorkspaceDTO } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load agents");
  }
  lastAgentWorkspace = data.data?.workspace ?? null;
  return Array.isArray(data.data?.agents) ? data.data!.agents! : [];
}

export async function createAgent(
  token: string,
  name: string,
  description?: string,
  config?: Record<string, unknown>,
): Promise<string> {
  const payload: Record<string, unknown> = {
    name,
    description: description ?? "",
  };
  if (config && typeof config === "object") {
    payload.config = config;
  }
  const res = await fetch(`${API_BASE}/agents`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const data = (await parseJson(res)) as { data?: { agent_id?: string } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not create agent");
  }
  const id = data.data?.agent_id;
  if (!id) throw new Error("Invalid agent response");
  return id;
}

export async function getAgent(token: string, id: string): Promise<AgentDTO> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: AgentDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load agent");
  }
  const raw = data.data;
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid agent response");
  }
  return raw;
}

export async function deleteAgent(token: string, id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not delete agent");
  }
}

export async function addAgentLayer(
  token: string,
  agentId: string,
  body: { instance_id: string; role: string; priority: number },
): Promise<void> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/layers`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not attach instance");
  }
}

export async function removeAgentLayer(token: string, agentId: string, instanceId: string): Promise<void> {
  const res = await fetch(
    `${API_BASE}/agents/${encodeURIComponent(agentId)}/layers/${encodeURIComponent(instanceId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not detach instance");
  }
}

export async function patchAgentLayer(token: string, agentId: string, instanceId: string, body: { enabled: boolean }): Promise<void> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/layers/${encodeURIComponent(instanceId)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not update layer");
  }
}

export async function patchAgent(
  token: string,
  id: string,
  body: { name?: string; status?: "active" | "paused"; config?: Record<string, unknown> },
): Promise<void> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not update agent");
  }
}

export async function agentQuery(
  token: string,
  agentId: string,
  body: { query: string; top_k?: number; user_id?: string; session_id?: string },
): Promise<unknown> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/query`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Query failed");
  }
  return data.data;
}

export type AgentContextLayerDTO = {
  instance_id: string;
  memory_type: string;
  role: string;
  priority: number;
  content: string;
  tokens: number;
  citation_refs?: string[];
};

export type AgentContextDTO = {
  agent_id: string;
  scope_user_id: string;
  scope_session_id: string;
  layers: AgentContextLayerDTO[];
  layers_used: string[];
  layers_skipped: string[];
  combined_context: string;
  total_tokens: number;
  max_context_tokens: number;
  truncated: boolean;
  why_included?: Record<string, unknown>;
};

function parseAgentContextPayload(raw: unknown): AgentContextDTO {
  const o = (raw ?? {}) as Record<string, unknown>;
  const layersRaw = o.layers;
  const layers: AgentContextLayerDTO[] = Array.isArray(layersRaw)
    ? (layersRaw as unknown[]).map((row) => {
        const r = row as Record<string, unknown>;
        return {
          instance_id: String(r.instance_id ?? ""),
          memory_type: String(r.memory_type ?? ""),
          role: String(r.role ?? ""),
          priority: typeof r.priority === "number" ? r.priority : 0,
          content: typeof r.content === "string" ? r.content : "",
          tokens: typeof r.tokens === "number" ? r.tokens : 0,
          citation_refs: Array.isArray(r.citation_refs) ? (r.citation_refs as string[]) : undefined,
        };
      })
    : [];
  return {
    agent_id: String(o.agent_id ?? ""),
    scope_user_id: typeof o.scope_user_id === "string" ? o.scope_user_id : "",
    scope_session_id: typeof o.scope_session_id === "string" ? o.scope_session_id : "",
    layers,
    layers_used: Array.isArray(o.layers_used) ? (o.layers_used as string[]) : [],
    layers_skipped: Array.isArray(o.layers_skipped) ? (o.layers_skipped as string[]) : [],
    combined_context: typeof o.combined_context === "string" ? o.combined_context : "",
    total_tokens: typeof o.total_tokens === "number" ? o.total_tokens : 0,
    max_context_tokens: typeof o.max_context_tokens === "number" ? o.max_context_tokens : 8000,
    truncated: o.truncated === true,
    why_included: o.why_included && typeof o.why_included === "object" ? (o.why_included as Record<string, unknown>) : undefined,
  };
}

export async function fetchAgentContext(
  token: string,
  agentId: string,
  body: { user_id: string; session_id?: string },
): Promise<AgentContextDTO> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/context`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      user_id: body.user_id,
      session_id: body.session_id,
    }),
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load context");
  }
  return parseAgentContextPayload(data.data);
}

export type AgentSnapshotDTO = {
  id: string;
  agent_id: string;
  user_id: string;
  scope_user_id: string;
  scope_session_id: string;
  combined_context: string;
  total_tokens: number;
  max_context_tokens: number;
  truncated: boolean;
  layers_used: string[];
  layers_skipped: string[];
  created_at: string;
  updated_at: string;
  is_stale: boolean;
  version: number;
  stale_reason?: string;
  layer_details?: unknown[];
};

function parseAgentSnapshotPayload(raw: unknown): AgentSnapshotDTO {
  const o = (raw ?? {}) as Record<string, unknown>;
  return {
    id: String(o.id ?? ""),
    agent_id: String(o.agent_id ?? ""),
    user_id: String(o.user_id ?? ""),
    scope_user_id: typeof o.scope_user_id === "string" ? o.scope_user_id : "",
    scope_session_id: typeof o.scope_session_id === "string" ? o.scope_session_id : "",
    combined_context: typeof o.combined_context === "string" ? o.combined_context : "",
    total_tokens: typeof o.total_tokens === "number" ? o.total_tokens : 0,
    max_context_tokens: typeof o.max_context_tokens === "number" ? o.max_context_tokens : 8000,
    truncated: o.truncated === true,
    layers_used: Array.isArray(o.layers_used) ? (o.layers_used as string[]) : [],
    layers_skipped: Array.isArray(o.layers_skipped) ? (o.layers_skipped as string[]) : [],
    created_at: String(o.created_at ?? ""),
    updated_at: String(o.updated_at ?? ""),
    is_stale: o.is_stale === true,
    version: typeof o.version === "number" ? o.version : 1,
    stale_reason: typeof o.stale_reason === "string" ? o.stale_reason : undefined,
    layer_details: Array.isArray(o.layer_details) ? o.layer_details : undefined,
  };
}

export async function agentSnapshotList(token: string, agentId: string): Promise<AgentSnapshotDTO[]> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/snapshots`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not list snapshots");
  }
  const raw = data.data;
  if (!Array.isArray(raw)) return [];
  return raw.map(parseAgentSnapshotPayload);
}

export async function agentSnapshotGet(
  token: string,
  agentId: string,
  params: { user_id: string; session_id?: string },
): Promise<AgentSnapshotDTO> {
  const q = new URLSearchParams();
  q.set("user_id", params.user_id);
  if (params.session_id) q.set("session_id", params.session_id);
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/snapshot?${q.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Snapshot not found");
  }
  return parseAgentSnapshotPayload(data.data);
}

export async function agentSnapshotRefresh(
  token: string,
  agentId: string,
  body: { user_id: string; session_id?: string; max_age_seconds?: number },
): Promise<AgentSnapshotDTO> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/snapshot`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      user_id: body.user_id,
      session_id: body.session_id,
      max_age_seconds: body.max_age_seconds,
    }),
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not refresh snapshot");
  }
  return parseAgentSnapshotPayload(data.data);
}

export type SnapshotHistoryRowDTO = {
  version: number;
  tokens: number;
  layers: number;
  created_at: string;
  preview: string;
  rollback_reason?: string;
};

export async function agentSnapshotHistory(token: string, snapshotId: string): Promise<SnapshotHistoryRowDTO[]> {
  const res = await fetch(`${API_BASE}/snapshots/${encodeURIComponent(snapshotId)}/history`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load history");
  }
  const raw = data.data;
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      version: typeof r.version === "number" ? r.version : 0,
      tokens: typeof r.tokens === "number" ? r.tokens : 0,
      layers: typeof r.layers === "number" ? r.layers : 0,
      created_at: String(r.created_at ?? ""),
      preview: typeof r.preview === "string" ? r.preview : "",
      rollback_reason: typeof r.rollback_reason === "string" ? r.rollback_reason : undefined,
    };
  });
}

export async function agentSnapshotRollback(
  token: string,
  snapshotId: string,
  body: { version: number },
): Promise<AgentSnapshotDTO> {
  const res = await fetch(`${API_BASE}/snapshots/${encodeURIComponent(snapshotId)}/rollback`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Rollback failed");
  }
  return parseAgentSnapshotPayload(data.data);
}

export async function agentSnapshotFreshness(
  token: string,
  snapshotId: string,
  maxAgeSeconds?: number,
): Promise<{ is_fresh: boolean; last_updated: string; age_seconds: number; max_age_seconds: number }> {
  const q = maxAgeSeconds != null && maxAgeSeconds > 0 ? `?max_age_seconds=${encodeURIComponent(String(maxAgeSeconds))}` : "";
  const res = await fetch(`${API_BASE}/snapshots/${encodeURIComponent(snapshotId)}/freshness${q}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: Record<string, unknown> } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Freshness check failed");
  }
  const d = data.data ?? {};
  return {
    is_fresh: d.is_fresh === true,
    last_updated: String(d.last_updated ?? ""),
    age_seconds: typeof d.age_seconds === "number" ? d.age_seconds : 0,
    max_age_seconds: typeof d.max_age_seconds === "number" ? d.max_age_seconds : 0,
  };
}

export type AgentCoreMemoryUsersStatsDTO = {
  users_with_core: number;
  self_edit_ops_7d: number;
  avg_core_size: number;
  snapshots_stored: number;
  self_editing_on: boolean;
};

export type AgentCoreMemoryUserDTO = {
  scope_user_id: string;
  preview: string;
  status: string;
  updated_at: string;
  ops_total: number;
  ops_7d: number;
  token_count: number;
};

export type AgentCoreMemorySnapshotDTO = {
  key: string;
  updated_at: string;
  token_count: number;
};

export type AgentCoreMemoryDetailDTO = {
  agent_id: string;
  working_instance_id: string;
  scope_user_id: string;
  sections: Record<string, string>;
  section_order: string[];
  section_tokens: Record<string, number>;
  token_count: number;
  max_tokens: number;
  updated_at?: string;
  self_editing_active: boolean;
  users_with_core: number;
  self_edit_ops_7d: number;
  avg_core_size: number;
  snapshots_stored: number;
  user_ops_total: number;
  user_ops_7d: number;
  snapshots: AgentCoreMemorySnapshotDTO[];
};

export type AgentCoreMemoryAuditRowDTO = {
  id: string;
  actor: string;
  action: string;
  target_kind: string;
  rationale: string;
  created_at: string;
  payload?: unknown;
  section?: string;
  before?: string;
  after?: string;
  snapshot_key?: string;
  pre_snapshot_key?: string;
};

function parseCoreSnapshot(raw: unknown): AgentCoreMemorySnapshotDTO {
  const o = (raw ?? {}) as Record<string, unknown>;
  return {
    key: String(o.key ?? ""),
    updated_at: String(o.updated_at ?? ""),
    token_count: typeof o.token_count === "number" ? o.token_count : 0,
  };
}

function parseCoreDetail(raw: unknown): AgentCoreMemoryDetailDTO {
  const o = (raw ?? {}) as Record<string, unknown>;
  const sectionsRaw = o.sections;
  const sectionTokensRaw = o.section_tokens;
  const sections: Record<string, string> =
    sectionsRaw && typeof sectionsRaw === "object" && !Array.isArray(sectionsRaw)
      ? Object.fromEntries(
          Object.entries(sectionsRaw as Record<string, unknown>).map(([k, v]) => [k, typeof v === "string" ? v : ""]),
        )
      : {};
  const sectionTokens: Record<string, number> =
    sectionTokensRaw && typeof sectionTokensRaw === "object" && !Array.isArray(sectionTokensRaw)
      ? Object.fromEntries(
          Object.entries(sectionTokensRaw as Record<string, unknown>).map(([k, v]) => [k, typeof v === "number" ? v : 0]),
        )
      : {};
  return {
    agent_id: String(o.agent_id ?? ""),
    working_instance_id: String(o.working_instance_id ?? ""),
    scope_user_id: String(o.scope_user_id ?? ""),
    sections,
    section_order: Array.isArray(o.section_order) ? (o.section_order as string[]) : [],
    section_tokens: sectionTokens,
    token_count: typeof o.token_count === "number" ? o.token_count : 0,
    max_tokens: typeof o.max_tokens === "number" ? o.max_tokens : 4000,
    updated_at: typeof o.updated_at === "string" ? o.updated_at : undefined,
    self_editing_active: o.self_editing_active === true,
    users_with_core: typeof o.users_with_core === "number" ? o.users_with_core : 0,
    self_edit_ops_7d: typeof o.self_edit_ops_7d === "number" ? o.self_edit_ops_7d : 0,
    avg_core_size: typeof o.avg_core_size === "number" ? o.avg_core_size : 0,
    snapshots_stored: typeof o.snapshots_stored === "number" ? o.snapshots_stored : 0,
    user_ops_total: typeof o.user_ops_total === "number" ? o.user_ops_total : 0,
    user_ops_7d: typeof o.user_ops_7d === "number" ? o.user_ops_7d : 0,
    snapshots: Array.isArray(o.snapshots) ? o.snapshots.map(parseCoreSnapshot) : [],
  };
}

export async function agentCoreMemoryUsers(
  token: string,
  agentId: string,
  q?: string,
): Promise<{ users: AgentCoreMemoryUserDTO[]; stats: AgentCoreMemoryUsersStatsDTO }> {
  const qp = new URLSearchParams();
  if (q && q.trim()) qp.set("q", q.trim());
  const suffix = qp.size ? `?${qp.toString()}` : "";
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/core-memory/users${suffix}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: Record<string, unknown> } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load core-memory users");
  }
  const d = data.data ?? {};
  const usersRaw = d.users;
  const statsRaw = d.stats as Record<string, unknown> | undefined;
  const users: AgentCoreMemoryUserDTO[] = Array.isArray(usersRaw)
    ? usersRaw.map((row) => {
        const r = row as Record<string, unknown>;
        return {
          scope_user_id: String(r.scope_user_id ?? ""),
          preview: typeof r.preview === "string" ? r.preview : "",
          status: typeof r.status === "string" ? r.status : "active",
          updated_at: String(r.updated_at ?? ""),
          ops_total: typeof r.ops_total === "number" ? r.ops_total : 0,
          ops_7d: typeof r.ops_7d === "number" ? r.ops_7d : 0,
          token_count: typeof r.token_count === "number" ? r.token_count : 0,
        };
      })
    : [];
  return {
    users,
    stats: {
      users_with_core: typeof statsRaw?.users_with_core === "number" ? statsRaw.users_with_core : 0,
      self_edit_ops_7d: typeof statsRaw?.self_edit_ops_7d === "number" ? statsRaw.self_edit_ops_7d : 0,
      avg_core_size: typeof statsRaw?.avg_core_size === "number" ? statsRaw.avg_core_size : 0,
      snapshots_stored: typeof statsRaw?.snapshots_stored === "number" ? statsRaw.snapshots_stored : 0,
      self_editing_on: statsRaw?.self_editing_on === true,
    },
  };
}

export async function agentCoreMemoryDetail(
  token: string,
  agentId: string,
  userId: string,
): Promise<AgentCoreMemoryDetailDTO> {
  const q = new URLSearchParams();
  q.set("user_id", userId);
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/core-memory?${q.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load core-memory details");
  }
  return parseCoreDetail(data.data);
}

export async function patchAgentCoreMemorySection(
  token: string,
  agentId: string,
  body: { user_id: string; section: string; content: string; reason?: string },
): Promise<Pick<AgentCoreMemoryDetailDTO, "sections" | "section_order" | "section_tokens" | "token_count" | "max_tokens" | "updated_at">> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/core-memory`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: Record<string, unknown> } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not update section");
  }
  const d = parseCoreDetail(data.data ?? {});
  return {
    sections: d.sections,
    section_order: d.section_order,
    section_tokens: d.section_tokens,
    token_count: d.token_count,
    max_tokens: d.max_tokens,
    updated_at: d.updated_at,
  };
}

export async function rollbackAgentCoreMemory(
  token: string,
  agentId: string,
  body: { user_id: string; snapshot_key: string; reason?: string },
): Promise<Pick<AgentCoreMemoryDetailDTO, "sections" | "section_order" | "section_tokens" | "token_count" | "max_tokens" | "updated_at">> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/core-memory/rollback`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: Record<string, unknown> } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not rollback core memory");
  }
  const d = parseCoreDetail(data.data ?? {});
  return {
    sections: d.sections,
    section_order: d.section_order,
    section_tokens: d.section_tokens,
    token_count: d.token_count,
    max_tokens: d.max_tokens,
    updated_at: d.updated_at,
  };
}

export async function agentCoreMemoryAudit(
  token: string,
  agentId: string,
  params: { user_id: string; action?: string; limit?: number },
): Promise<AgentCoreMemoryAuditRowDTO[]> {
  const q = new URLSearchParams();
  q.set("user_id", params.user_id);
  if (params.action) q.set("action", params.action);
  if (params.limit && params.limit > 0) q.set("limit", String(params.limit));
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/core-memory/audit?${q.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load core-memory audit");
  }
  if (!Array.isArray(data.data)) return [];
  return data.data.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      id: String(r.id ?? ""),
      actor: String(r.actor ?? ""),
      action: String(r.action ?? ""),
      target_kind: String(r.target_kind ?? ""),
      rationale: typeof r.rationale === "string" ? r.rationale : "",
      created_at: String(r.created_at ?? ""),
      payload: r.payload,
      section: typeof r.section === "string" ? r.section : undefined,
      before: typeof r.before === "string" ? r.before : undefined,
      after: typeof r.after === "string" ? r.after : undefined,
      snapshot_key: typeof r.snapshot_key === "string" ? r.snapshot_key : undefined,
      pre_snapshot_key: typeof r.pre_snapshot_key === "string" ? r.pre_snapshot_key : undefined,
    };
  });
}

export type AgentChatDTO = {
  id: string;
  agent_id: string;
  title: string;
  scope_user_id?: string;
  created_at: string;
  updated_at: string;
  message_count?: number;
};

export type AgentChatMessageDTO = {
  id: number;
  role: string;
  content: string;
  created_at: string;
  meta?: unknown;
};

export async function listAgentChats(token: string, agentId: string): Promise<AgentChatDTO[]> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/chats`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: { chats?: unknown } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load chats");
  }
  const raw = data.data?.chats;
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      id: String(r.id ?? ""),
      agent_id: String(r.agent_id ?? ""),
      title: String(r.title ?? ""),
      scope_user_id: typeof r.scope_user_id === "string" ? r.scope_user_id : undefined,
      created_at: String(r.created_at ?? ""),
      updated_at: String(r.updated_at ?? ""),
      message_count: typeof r.message_count === "number" ? r.message_count : 0,
    };
  });
}

export async function createAgentChat(
  token: string,
  agentId: string,
  body: { title?: string; scope_user_id?: string },
): Promise<string> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/chats`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: { id?: string } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not create chat");
  }
  const id = data.data?.id;
  if (!id) throw new Error("Invalid chat response");
  return id;
}

export async function deleteAgentChat(token: string, agentId: string, chatId: string): Promise<void> {
  const res = await fetch(
    `${API_BASE}/agents/${encodeURIComponent(agentId)}/chats/${encodeURIComponent(chatId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not delete chat");
  }
}

export async function clearAgentChatMessages(token: string, agentId: string, chatId: string): Promise<void> {
  const res = await fetch(
    `${API_BASE}/agents/${encodeURIComponent(agentId)}/chats/${encodeURIComponent(chatId)}/clear`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not clear chat");
  }
}

export async function listAgentChatMessages(
  token: string,
  agentId: string,
  chatId: string,
  limit?: number,
): Promise<AgentChatMessageDTO[]> {
  const q = limit != null && limit > 0 ? `?limit=${encodeURIComponent(String(limit))}` : "";
  const res = await fetch(
    `${API_BASE}/agents/${encodeURIComponent(agentId)}/chats/${encodeURIComponent(chatId)}/messages${q}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = (await parseJson(res)) as { data?: { messages?: unknown } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load messages");
  }
  const raw = data.data?.messages;
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      id: typeof r.id === "number" ? r.id : Number(r.id ?? 0),
      role: String(r.role ?? ""),
      content: String(r.content ?? ""),
      created_at: String(r.created_at ?? ""),
      meta: r.meta,
    };
  });
}

export type AgentChatTurnDTO = {
  user_message_id: number;
  assistant_message_id: number;
  assistant: string;
  meta: unknown;
  tokens_llm: number;
};

export async function postAgentChatMessage(
  token: string,
  agentId: string,
  chatId: string,
  body: { content: string; top_k?: number; user_id?: string; user_starred?: boolean },
): Promise<AgentChatTurnDTO> {
  const res = await fetch(
    `${API_BASE}/agents/${encodeURIComponent(agentId)}/chats/${encodeURIComponent(chatId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  const data = (await parseJson(res)) as { data?: Record<string, unknown> } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Message failed");
  }
  const d = data.data;
  if (!d || typeof d !== "object") throw new Error("Invalid chat turn response");
  return {
    user_message_id: Number(d.user_message_id ?? 0),
    assistant_message_id: Number(d.assistant_message_id ?? 0),
    assistant: String(d.assistant ?? ""),
    meta: d.meta,
    tokens_llm: typeof d.tokens_llm === "number" ? d.tokens_llm : 0,
  };
}

export type AgentConversationSessionDTO = {
  id: string;
  agent_id: string;
  scope_user_id: string;
  scope_session_id: string;
  channel: string;
  preview: string;
  message_count: number;
  tokens_total: number;
  latency_ms_avg?: number;
  flagged_for_review: boolean;
  created_at: string;
  last_message_at: string;
};

export type AgentConversationMessageDTO = {
  id: number;
  role: string;
  content: string;
  created_at: string;
  meta?: unknown;
};

export type AgentConversationListDTO = {
  sessions: AgentConversationSessionDTO[];
  total_count: number;
  days: number;
};

export type AgentConversationDetailDTO = {
  session: AgentConversationSessionDTO;
  messages: AgentConversationMessageDTO[];
};

function parseConversationSession(r: Record<string, unknown>): AgentConversationSessionDTO {
  return {
    id: String(r.id ?? ""),
    agent_id: String(r.agent_id ?? ""),
    scope_user_id: String(r.scope_user_id ?? ""),
    scope_session_id: String(r.scope_session_id ?? ""),
    channel: String(r.channel ?? "api"),
    preview: String(r.preview ?? ""),
    message_count: typeof r.message_count === "number" ? r.message_count : 0,
    tokens_total: typeof r.tokens_total === "number" ? r.tokens_total : 0,
    latency_ms_avg: typeof r.latency_ms_avg === "number" ? r.latency_ms_avg : undefined,
    flagged_for_review: r.flagged_for_review === true,
    created_at: String(r.created_at ?? ""),
    last_message_at: String(r.last_message_at ?? ""),
  };
}

export async function listAgentConversations(
  token: string,
  agentId: string,
  params?: { q?: string; channel?: string; days?: number; limit?: number },
): Promise<AgentConversationListDTO> {
  const sp = new URLSearchParams();
  if (params?.q?.trim()) sp.set("q", params.q.trim());
  if (params?.channel?.trim()) sp.set("channel", params.channel.trim());
  if (params?.days != null && params.days > 0) sp.set("days", String(params.days));
  if (params?.limit != null && params.limit > 0) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  const res = await fetch(
    `${API_BASE}/agents/${encodeURIComponent(agentId)}/conversations${qs ? `?${qs}` : ""}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = (await parseJson(res)) as { data?: Record<string, unknown> } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load conversations");
  }
  const d = data.data ?? {};
  const raw = d.sessions;
  const sessions = Array.isArray(raw)
    ? raw.map((row) => parseConversationSession(row as Record<string, unknown>))
    : [];
  return {
    sessions,
    total_count: typeof d.total_count === "number" ? d.total_count : sessions.length,
    days: typeof d.days === "number" ? d.days : 7,
  };
}

export async function getAgentConversation(
  token: string,
  agentId: string,
  sessionId: string,
): Promise<AgentConversationDetailDTO> {
  const res = await fetch(
    `${API_BASE}/agents/${encodeURIComponent(agentId)}/conversations/${encodeURIComponent(sessionId)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = (await parseJson(res)) as { data?: Record<string, unknown> } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load conversation");
  }
  const d = data.data ?? {};
  const sess = parseConversationSession((d.session as Record<string, unknown>) ?? {});
  const raw = d.messages;
  const messages = Array.isArray(raw)
    ? raw.map((row) => {
        const r = row as Record<string, unknown>;
        return {
          id: typeof r.id === "number" ? r.id : Number(r.id ?? 0),
          role: String(r.role ?? ""),
          content: String(r.content ?? ""),
          created_at: String(r.created_at ?? ""),
          meta: r.meta,
        };
      })
    : [];
  return { session: sess, messages };
}

export async function patchAgentConversation(
  token: string,
  agentId: string,
  sessionId: string,
  body: { flagged_for_review: boolean },
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/agents/${encodeURIComponent(agentId)}/conversations/${encodeURIComponent(sessionId)}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not update conversation");
  }
}

export async function saveAgentChatTurnEpisode(
  token: string,
  agentId: string,
  chatId: string,
  messageId: number,
  body?: { user_id?: string },
): Promise<{ saved: boolean; instance_id: string; assistant_message_id: number; user_message_id: number }> {
  const res = await fetch(
    `${API_BASE}/agents/${encodeURIComponent(agentId)}/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(String(messageId))}/save-episode`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body ?? {}),
    },
  );
  const data = (await parseJson(res)) as { data?: Record<string, unknown> } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not save episode for turn");
  }
  const d = data.data;
  if (!d || typeof d !== "object") throw new Error("Invalid save-episode response");
  return {
    saved: d.saved === true,
    instance_id: typeof d.instance_id === "string" ? d.instance_id : "",
    assistant_message_id: Number(d.assistant_message_id ?? 0),
    user_message_id: Number(d.user_message_id ?? 0),
  };
}

export async function ingestViaAgent(
  token: string,
  agentId: string,
  body: Record<string, unknown>,
): Promise<unknown> {
  const res = await fetch(`${API_BASE}/agents/${encodeURIComponent(agentId)}/ingest`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Ingest failed");
  }
  return data.data;
}

export type MemoryInstanceDTO = {
  id: string;
  name: string;
  memory_type: string;
  status: string;
  config: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export type MemoryWorkspaceDTO = {
  type: "user" | "organization";
  id: string;
  role: "owner" | "admin" | "member" | string;
  can_manage: boolean;
  can_create: boolean;
  billing_available: boolean;
  plan_slug?: string;
  current_period_end?: string;
  plan_name?: string;
  plan?: Pick<PlanDTO, "name" | "max_instances" | "max_storage_mb" | "allowed_memory_types" | "gardener_enabled" | "reflective_enabled" | "bi_temporal_enabled">;
};

let lastMemoryWorkspace: MemoryWorkspaceDTO | null = null;

export function getLastMemoryWorkspace(): MemoryWorkspaceDTO | null {
  return lastMemoryWorkspace;
}

export function getMemoryWorkspace(organizationID?: string): MemoryWorkspaceDTO | null {
  if (organizationID && lastMemoryWorkspace?.type === "organization" && lastMemoryWorkspace.id === organizationID) {
    return lastMemoryWorkspace;
  }
  return null;
}

export function setLastMemoryWorkspace(workspace: MemoryWorkspaceDTO | null): void {
  lastMemoryWorkspace = workspace;
}

export function isOrganizationMemoryWorkspace(): boolean {
  return workspaceOrganizationID() !== null;
}

function normalizeMemoryInstance(raw: unknown): MemoryInstanceDTO {
  const now = new Date().toISOString();
  const fallback = {
    id: "",
    name: "Untitled",
    memory_type: "",
    status: "active",
    config: {} as Record<string, unknown>,
    created_at: now,
    updated_at: now,
  };
  if (!raw || typeof raw !== "object") return fallback;
  const r = raw as Record<string, unknown>;
  const cfg = r.config;
  const config: Record<string, unknown> =
    cfg != null && typeof cfg === "object" && !Array.isArray(cfg) ? (cfg as Record<string, unknown>) : {};
  return {
    id: String(r.id ?? ""),
    name: String(r.name ?? "Untitled"),
    memory_type: String(r.memory_type ?? "")
      .toLowerCase()
      .trim(),
    status: String(r.status ?? "active"),
    config,
    created_at: String(r.created_at ?? now),
    updated_at: String(r.updated_at ?? now),
  };
}

export async function listInstances(token: string): Promise<MemoryInstanceDTO[]> {
  const res = await fetch(`${API_BASE}/instances`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: { instances?: unknown; workspace?: MemoryWorkspaceDTO } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load instances");
  }
  lastMemoryWorkspace = data.data?.workspace ?? null;
  const rawList = data.data?.instances;
  return Array.isArray(rawList) ? rawList.map(normalizeMemoryInstance) : [];
}

export async function createInstance(
  token: string,
  body: { name: string; memory_type: string; config?: Record<string, unknown> },
): Promise<string> {
  const res = await fetch(`${API_BASE}/instances`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data: { id: string } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not create instance");
  }
  return data.data.id;
}

export async function getInstance(token: string, id: string): Promise<MemoryInstanceDTO> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: { instance?: MemoryInstanceDTO } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load instance");
  }
  const raw = data.data?.instance;
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid instance response");
  }
  return normalizeMemoryInstance(raw);
}

export type RAGStatsDTO = {
  chunk_count: number;
  source_count: number;
  topic_cluster_count: number;
  last_ingest_at?: string;
  queries_today: number;
  avg_topk_score?: number;
  coverage_percent?: number;
  high_conf_percent?: number;
};

export type RAGTopicClusterDTO = {
  id: string;
  title: string;
  tags: string[];
  chunk_count: number;
  score: number;
};

export async function getRagStats(token: string, instanceId: string): Promise<RAGStatsDTO> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/rag/stats`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load RAG stats");
  }
  const d = data.data;
  if (!d || typeof d !== "object") {
    return {
      chunk_count: 0,
      source_count: 0,
      topic_cluster_count: 0,
      queries_today: 0,
    };
  }
  const o = d as Record<string, unknown>;
  return {
    chunk_count: typeof o.chunk_count === "number" && !Number.isNaN(o.chunk_count) ? o.chunk_count : 0,
    source_count: typeof o.source_count === "number" && !Number.isNaN(o.source_count) ? o.source_count : 0,
    topic_cluster_count:
      typeof o.topic_cluster_count === "number" && !Number.isNaN(o.topic_cluster_count) ? o.topic_cluster_count : 0,
    last_ingest_at: typeof o.last_ingest_at === "string" ? o.last_ingest_at : undefined,
    queries_today: typeof o.queries_today === "number" && !Number.isNaN(o.queries_today) ? o.queries_today : 0,
    avg_topk_score: typeof o.avg_topk_score === "number" && !Number.isNaN(o.avg_topk_score) ? o.avg_topk_score : undefined,
    coverage_percent:
      typeof o.coverage_percent === "number" && !Number.isNaN(o.coverage_percent) ? o.coverage_percent : undefined,
    high_conf_percent:
      typeof o.high_conf_percent === "number" && !Number.isNaN(o.high_conf_percent) ? o.high_conf_percent : undefined,
  };
}

export async function getRagTopics(token: string, instanceId: string): Promise<RAGTopicClusterDTO[]> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/rag/topics`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: { topics: RAGTopicClusterDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load topics");
  }
  const topics = data.data?.topics;
  const list = Array.isArray(topics) ? topics : [];
  return list
    .map((t): RAGTopicClusterDTO | null => {
      if (!t || typeof t !== "object") return null;
      const o = t as Record<string, unknown>;
      const tagsRaw = o.tags;
      const tags = Array.isArray(tagsRaw) ? tagsRaw.filter((x): x is string => typeof x === "string") : [];
      const score = typeof o.score === "number" && !Number.isNaN(o.score) ? o.score : 0;
      return {
        id: String(o.id ?? ""),
        title: typeof o.title === "string" ? o.title : String(o.title ?? ""),
        tags,
        chunk_count: typeof o.chunk_count === "number" && !Number.isNaN(o.chunk_count) ? o.chunk_count : 0,
        score,
      };
    })
    .filter((x): x is RAGTopicClusterDTO => x != null);
}

export async function deleteInstance(token: string, id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not delete instance");
  }
}

export type IngestResultDTO = {
  chunks_added: number;
  tokens_consumed: number;
  wiki_concepts_added?: number;
  wiki_extraction_note?: string;
  graph_entities_added?: number;
  graph_relations_added?: number;
  graph_extraction_note?: string;
};

export async function ingestInstance(
  token: string,
  id: string,
  body: {
    text: string;
    user_id?: string;
    session_id?: string;
    valid_from?: string;
    valid_until?: string;
    source_label?: string;
    source_title?: string;
    concepts?: Array<{ title: string; description: string }>;
    consent?: boolean;
    reaction_state?: string;
    epistemic?: string;
    intensity?: number;
    valence?: string;
  },
): Promise<IngestResultDTO> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(id)}/ingest`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data: IngestResultDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Ingest failed");
  }
  return data.data;
}

export type QueryResultDTO = {
  message: string;
  citations: Array<{ chunk_id: string; snippet: string; score: number }>;
  tokens_used: number;
  synthesized?: boolean;
  wiki_related_concepts?: Array<{ id: string; title: string; state: string }>;
};

export async function queryInstance(
  token: string,
  id: string,
  body: { query: string; top_k?: number; user_id?: string; session_id?: string; as_of?: string; synthesize?: boolean },
): Promise<QueryResultDTO> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(id)}/query`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: QueryResultDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Query failed");
  }
  const d = data.data;
  if (!d || typeof d !== "object") {
    throw new Error("Invalid query response");
  }
  const relRaw = (d as { wiki_related_concepts?: unknown }).wiki_related_concepts;
  let wiki_related_concepts: QueryResultDTO["wiki_related_concepts"];
  if (Array.isArray(relRaw)) {
    wiki_related_concepts = relRaw
      .map((x) => {
        if (!x || typeof x !== "object") return null;
        const o = x as Record<string, unknown>;
        const id = typeof o.id === "string" ? o.id : "";
        const title = typeof o.title === "string" ? o.title : "";
        const state = typeof o.state === "string" ? o.state : "";
        if (!id) return null;
        return { id, title, state };
      })
      .filter((x): x is NonNullable<typeof x> => x != null);
    if (wiki_related_concepts.length === 0) wiki_related_concepts = undefined;
  }
  const synRaw = (d as { synthesized?: unknown }).synthesized;
  const synthesized = synRaw === true;
  return {
    message: typeof d.message === "string" ? d.message : "",
    citations: Array.isArray(d.citations) ? d.citations : [],
    tokens_used: typeof d.tokens_used === "number" && !Number.isNaN(d.tokens_used) ? d.tokens_used : 0,
    synthesized,
    wiki_related_concepts,
  };
}

export type GraphStatsDTO = {
  entities_count: number;
  relations_count: number;
  repair_open_count: number;
  avg_confidence: number;
  disputed_count: number;
  entity_types_count: number;
};

export async function getGraphStats(token: string, instanceId: string): Promise<GraphStatsDTO> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/graph/stats`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load graph stats");
  }
  const d = data.data;
  if (!d || typeof d !== "object") {
    return {
      entities_count: 0,
      relations_count: 0,
      repair_open_count: 0,
      avg_confidence: 0,
      disputed_count: 0,
      entity_types_count: 0,
    };
  }
  const o = d as Record<string, unknown>;
  const num = (k: string) => (typeof o[k] === "number" && !Number.isNaN(o[k] as number) ? (o[k] as number) : 0);
  return {
    entities_count: Math.floor(num("entities_count")),
    relations_count: Math.floor(num("relations_count")),
    repair_open_count: Math.floor(num("repair_open_count")),
    avg_confidence: num("avg_confidence"),
    disputed_count: Math.floor(num("disputed_count")),
    entity_types_count: Math.floor(num("entity_types_count")),
  };
}

export type GraphEntityDTO = {
  id: string;
  name: string;
  entity_type: string;
  description: string;
  confidence: number;
  state: string;
  relation_count: number;
};

export async function listGraphEntities(token: string, instanceId: string, limit?: number): Promise<GraphEntityDTO[]> {
  const sp = new URLSearchParams();
  if (typeof limit === "number" && limit > 0) sp.set("limit", String(Math.floor(limit)));
  const qs = sp.toString();
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/graph/entities${qs ? `?${qs}` : ""}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = (await parseJson(res)) as { data?: { entities?: unknown } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not list graph entities");
  }
  const raw = data.data?.entities;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x): GraphEntityDTO | null => {
      if (!x || typeof x !== "object") return null;
      const r = x as Record<string, unknown>;
      const id = typeof r.id === "string" ? r.id : "";
      if (!id) return null;
      return {
        id,
        name: typeof r.name === "string" ? r.name : "",
        entity_type: typeof r.entity_type === "string" ? r.entity_type : "",
        description: typeof r.description === "string" ? r.description : "",
        confidence: typeof r.confidence === "number" && !Number.isNaN(r.confidence) ? r.confidence : 0,
        state: typeof r.state === "string" ? r.state : "",
        relation_count:
          typeof r.relation_count === "number" && !Number.isNaN(r.relation_count) ? Math.floor(r.relation_count) : 0,
      };
    })
    .filter((x): x is GraphEntityDTO => x != null);
}

export type GraphRelationDTO = {
  id: string;
  from_entity_id: string;
  from_name: string;
  to_entity_id: string;
  to_name: string;
  relation_type: string;
  confidence: number;
  state: string;
};

export async function listGraphRelations(token: string, instanceId: string, limit?: number): Promise<GraphRelationDTO[]> {
  const sp = new URLSearchParams();
  if (typeof limit === "number" && limit > 0) sp.set("limit", String(Math.floor(limit)));
  const qs = sp.toString();
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/graph/relations${qs ? `?${qs}` : ""}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = (await parseJson(res)) as { data?: { relations?: unknown } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not list graph relations");
  }
  const raw = data.data?.relations;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x): GraphRelationDTO | null => {
      if (!x || typeof x !== "object") return null;
      const r = x as Record<string, unknown>;
      const id = typeof r.id === "string" ? r.id : "";
      if (!id) return null;
      return {
        id,
        from_entity_id: typeof r.from_entity_id === "string" ? r.from_entity_id : "",
        from_name: typeof r.from_name === "string" ? r.from_name : "",
        to_entity_id: typeof r.to_entity_id === "string" ? r.to_entity_id : "",
        to_name: typeof r.to_name === "string" ? r.to_name : "",
        relation_type: typeof r.relation_type === "string" ? r.relation_type : "",
        confidence: typeof r.confidence === "number" && !Number.isNaN(r.confidence) ? r.confidence : 0,
        state: typeof r.state === "string" ? r.state : "",
      };
    })
    .filter((x): x is GraphRelationDTO => x != null);
}

export type GraphRepairItemDTO = {
  id: string;
  reason: string;
  priority: string;
  status: string;
  entity_id?: string;
  relation_id?: string;
  created_at: string;
};

export async function listGraphRepairQueue(token: string, instanceId: string, limit?: number): Promise<GraphRepairItemDTO[]> {
  const sp = new URLSearchParams();
  if (typeof limit === "number" && limit > 0) sp.set("limit", String(Math.floor(limit)));
  const qs = sp.toString();
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/graph/repair-queue${qs ? `?${qs}` : ""}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = (await parseJson(res)) as { data?: { items?: unknown } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not list repair queue");
  }
  const raw = data.data?.items;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x): GraphRepairItemDTO | null => {
      if (!x || typeof x !== "object") return null;
      const r = x as Record<string, unknown>;
      const id = typeof r.id === "string" ? r.id : "";
      if (!id) return null;
      const o: GraphRepairItemDTO = {
        id,
        reason: typeof r.reason === "string" ? r.reason : "",
        priority: typeof r.priority === "string" ? r.priority : "",
        status: typeof r.status === "string" ? r.status : "",
        created_at: typeof r.created_at === "string" ? r.created_at : "",
      };
      if (typeof r.entity_id === "string" && r.entity_id) o.entity_id = r.entity_id;
      if (typeof r.relation_id === "string" && r.relation_id) o.relation_id = r.relation_id;
      return o;
    })
    .filter((x): x is GraphRepairItemDTO => x != null);
}

export type GraphTraverseEdgeDTO = {
  from_entity_id: string;
  from_name: string;
  relation_type: string;
  to_entity_id: string;
  to_name: string;
  confidence: number;
};

export type GraphTraverseResultDTO = {
  start_entity_id: string;
  start_entity_name: string;
  depth: number;
  edges: GraphTraverseEdgeDTO[];
  entities_visited: number;
};

export async function traverseGraph(
  token: string,
  instanceId: string,
  body: { start_entity_id?: string; start_name?: string; depth?: number; user_id?: string },
): Promise<GraphTraverseResultDTO> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/graph/traverse`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Traverse failed");
  }
  const d = data.data;
  if (!d || typeof d !== "object") {
    throw new Error("Invalid traverse response");
  }
  const o = d as Record<string, unknown>;
  const edgesRaw = o.edges;
  const edges: GraphTraverseEdgeDTO[] = [];
  if (Array.isArray(edgesRaw)) {
    for (const e of edgesRaw) {
      if (!e || typeof e !== "object") continue;
      const er = e as Record<string, unknown>;
      edges.push({
        from_entity_id: typeof er.from_entity_id === "string" ? er.from_entity_id : "",
        from_name: typeof er.from_name === "string" ? er.from_name : "",
        relation_type: typeof er.relation_type === "string" ? er.relation_type : "",
        to_entity_id: typeof er.to_entity_id === "string" ? er.to_entity_id : "",
        to_name: typeof er.to_name === "string" ? er.to_name : "",
        confidence: typeof er.confidence === "number" && !Number.isNaN(er.confidence) ? er.confidence : 0,
      });
    }
  }
  return {
    start_entity_id: typeof o.start_entity_id === "string" ? o.start_entity_id : "",
    start_entity_name: typeof o.start_entity_name === "string" ? o.start_entity_name : "",
    depth: typeof o.depth === "number" && !Number.isNaN(o.depth) ? Math.floor(o.depth) : 0,
    edges,
    entities_visited:
      typeof o.entities_visited === "number" && !Number.isNaN(o.entities_visited) ? Math.floor(o.entities_visited) : 0,
  };
}

export type EpisodicStatsDTO = {
  episodes_count: number;
  avg_decay: number;
  users_count: number;
  oldest_entry?: string;
  coverage: number;
  queries_today: number;
  history_months: number;
  anchored_pct: number;
};

export type EpisodicEpisodeDTO = {
  id: string;
  content: string;
  user_scope?: string;
  session_scope?: string;
  decay_weight: number;
  valid_from?: string;
  valid_until?: string;
  created_at: string;
};

export async function getEpisodicStats(token: string, instanceId: string): Promise<EpisodicStatsDTO> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/episodic/stats`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load episodic stats");
  }
  const d = data.data;
  if (!d || typeof d !== "object") {
    return {
      episodes_count: 0,
      avg_decay: 0,
      users_count: 0,
      coverage: 0,
      queries_today: 0,
      history_months: 0,
      anchored_pct: 0,
    };
  }
  const o = d as Record<string, unknown>;
  return {
    episodes_count: typeof o.episodes_count === "number" && !Number.isNaN(o.episodes_count) ? o.episodes_count : 0,
    avg_decay: typeof o.avg_decay === "number" && !Number.isNaN(o.avg_decay) ? o.avg_decay : 0,
    users_count: typeof o.users_count === "number" && !Number.isNaN(o.users_count) ? o.users_count : 0,
    oldest_entry: typeof o.oldest_entry === "string" ? o.oldest_entry : undefined,
    coverage: typeof o.coverage === "number" && !Number.isNaN(o.coverage) ? o.coverage : 0,
    queries_today: typeof o.queries_today === "number" && !Number.isNaN(o.queries_today) ? o.queries_today : 0,
    history_months: typeof o.history_months === "number" && !Number.isNaN(o.history_months) ? o.history_months : 0,
    anchored_pct: typeof o.anchored_pct === "number" && !Number.isNaN(o.anchored_pct) ? o.anchored_pct : 0,
  };
}

export async function listEpisodicEpisodes(
  token: string,
  instanceId: string,
  opts?: { user_id?: string; limit?: number },
): Promise<EpisodicEpisodeDTO[]> {
  const sp = new URLSearchParams();
  if (opts?.user_id) sp.set("user_id", opts.user_id);
  if (typeof opts?.limit === "number" && opts.limit > 0) sp.set("limit", String(Math.floor(opts.limit)));
  const qs = sp.toString();
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/episodic/episodes${qs ? `?${qs}` : ""}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  const data = (await parseJson(res)) as { data?: { episodes?: unknown } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load episodes");
  }
  const eps = data.data?.episodes;
  const list = Array.isArray(eps) ? eps : [];
  return list
    .map((e): EpisodicEpisodeDTO | null => {
      if (!e || typeof e !== "object") return null;
      const o = e as Record<string, unknown>;
      const decay =
        typeof o.decay_weight === "number" && !Number.isNaN(o.decay_weight) ? o.decay_weight : 1;
      return {
        id: String(o.id ?? ""),
        content: typeof o.content === "string" ? o.content : "",
        user_scope: typeof o.user_scope === "string" ? o.user_scope : undefined,
        session_scope: typeof o.session_scope === "string" ? o.session_scope : undefined,
        decay_weight: decay,
        valid_from: typeof o.valid_from === "string" ? o.valid_from : undefined,
        valid_until: typeof o.valid_until === "string" ? o.valid_until : undefined,
        created_at: typeof o.created_at === "string" ? o.created_at : new Date(0).toISOString(),
      };
    })
    .filter((x): x is EpisodicEpisodeDTO => x != null);
}

export type ReflectiveStatsDTO = {
  patterns_count: number;
  patterns_sub: string;
  tensions_count: number;
  tensions_sub: string;
  reactions_count: number;
  users_tracked: number;
  reactions_sub: string;
  avg_confidence: number;
  pct_inferred: number;
  avg_confidence_sub: string;
  repair_queue: number;
  repair_queue_sub: string;
};

export async function getReflectiveStats(token: string, instanceId: string): Promise<ReflectiveStatsDTO> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/reflective/stats`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load reflective stats");
  }
  const d = data.data;
  if (!d || typeof d !== "object") {
    return {
      patterns_count: 0,
      patterns_sub: "",
      tensions_count: 0,
      tensions_sub: "",
      reactions_count: 0,
      users_tracked: 0,
      reactions_sub: "",
      avg_confidence: 0,
      pct_inferred: 0,
      avg_confidence_sub: "",
      repair_queue: 0,
      repair_queue_sub: "",
    };
  }
  const o = d as Record<string, unknown>;
  const num = (k: string) => (typeof o[k] === "number" && !Number.isNaN(o[k] as number) ? (o[k] as number) : 0);
  const str = (k: string) => (typeof o[k] === "string" ? o[k] as string : "");
  return {
    patterns_count: num("patterns_count"),
    patterns_sub: str("patterns_sub"),
    tensions_count: num("tensions_count"),
    tensions_sub: str("tensions_sub"),
    reactions_count: num("reactions_count"),
    users_tracked: num("users_tracked"),
    reactions_sub: str("reactions_sub"),
    avg_confidence: num("avg_confidence"),
    pct_inferred: num("pct_inferred"),
    avg_confidence_sub: str("avg_confidence_sub"),
    repair_queue: num("repair_queue"),
    repair_queue_sub: str("repair_queue_sub"),
  };
}

export type ReflectiveReactionDTO = {
  id: string;
  reaction_state: string;
  epistemic: string;
  user_id: string;
  intensity: number;
  confidence?: number;
  valence?: string;
  topic_tags?: string[];
  observed_cues?: string[];
  features?: Record<string, number>;
  content_preview?: string;
  reaction_summary?: string;
  created_at: string;
};

export async function listReflectiveReactions(
  token: string,
  instanceId: string,
  opts?: { user_id?: string; limit?: number },
): Promise<ReflectiveReactionDTO[]> {
  const sp = new URLSearchParams();
  if (opts?.user_id) sp.set("user_id", opts.user_id);
  if (typeof opts?.limit === "number" && opts.limit > 0) sp.set("limit", String(Math.floor(opts.limit)));
  const qs = sp.toString();
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/reflective/reactions${qs ? `?${qs}` : ""}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = (await parseJson(res)) as { data?: { reactions?: unknown } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load reactions");
  }
  const raw = data.data?.reactions;
  const list = Array.isArray(raw) ? raw : [];
  return list
    .map((row): ReflectiveReactionDTO | null => {
      if (!row || typeof row !== "object") return null;
      const r = row as Record<string, unknown>;
      const id = typeof r.id === "string" ? r.id : String(r.id ?? "");
      const intensity = typeof r.intensity === "number" && !Number.isNaN(r.intensity) ? r.intensity : 0;
      const eps = typeof r.epistemic === "string" ? r.epistemic.toLowerCase() : "inferred";
      const ep = eps === "explicit" ? "explicit" : "inferred";
      return {
        id,
        reaction_state: typeof r.reaction_state === "string" ? r.reaction_state : "",
        epistemic: ep,
        user_id: typeof r.user_id === "string" ? r.user_id : "",
        intensity,
        confidence: typeof r.confidence === "number" && !Number.isNaN(r.confidence) ? r.confidence : undefined,
        valence: typeof r.valence === "string" ? r.valence : undefined,
        topic_tags: Array.isArray(r.topic_tags)
          ? r.topic_tags.filter((x): x is string => typeof x === "string")
          : undefined,
        observed_cues: Array.isArray(r.observed_cues)
          ? r.observed_cues.filter((x): x is string => typeof x === "string")
          : undefined,
        features:
          r.features && typeof r.features === "object" && !Array.isArray(r.features)
            ? (r.features as Record<string, number>)
            : undefined,
        content_preview: typeof r.content_preview === "string" ? r.content_preview : undefined,
        reaction_summary: typeof r.reaction_summary === "string" ? r.reaction_summary : undefined,
        created_at: typeof r.created_at === "string" ? r.created_at : new Date(0).toISOString(),
      };
    })
    .filter((x): x is ReflectiveReactionDTO => x != null && x.id.length > 0);
}

export type ReflectivePatternDTO = {
  id: string;
  user_id: string;
  reaction_state: string;
  episode_count: number;
  first_seen: string;
  last_seen: string;
  title: string;
  summary: string;
  confidence: number;
  evidence?: string[];
  top_tags?: string[];
  recommended_action?: string;
};

export async function listReflectivePatterns(
  token: string,
  instanceId: string,
  opts?: { limit?: number },
): Promise<ReflectivePatternDTO[]> {
  const sp = new URLSearchParams();
  if (typeof opts?.limit === "number" && opts.limit > 0) sp.set("limit", String(Math.floor(opts.limit)));
  const qs = sp.toString();
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/reflective/patterns${qs ? `?${qs}` : ""}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = (await parseJson(res)) as { data?: { patterns?: unknown } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load patterns");
  }
  const raw = data.data?.patterns;
  const list = Array.isArray(raw) ? raw : [];
  return list
    .map((row): ReflectivePatternDTO | null => {
      if (!row || typeof row !== "object") return null;
      const r = row as Record<string, unknown>;
      return {
        id: typeof r.id === "string" ? r.id : String(r.id ?? ""),
        user_id: typeof r.user_id === "string" ? r.user_id : "",
        reaction_state: typeof r.reaction_state === "string" ? r.reaction_state : "",
        episode_count: typeof r.episode_count === "number" && !Number.isNaN(r.episode_count) ? r.episode_count : 0,
        first_seen: typeof r.first_seen === "string" ? r.first_seen : new Date(0).toISOString(),
        last_seen: typeof r.last_seen === "string" ? r.last_seen : new Date(0).toISOString(),
        title: typeof r.title === "string" ? r.title : "",
        summary: typeof r.summary === "string" ? r.summary : "",
        confidence: typeof r.confidence === "number" && !Number.isNaN(r.confidence) ? r.confidence : 0,
        evidence: Array.isArray(r.evidence) ? r.evidence.filter((x): x is string => typeof x === "string") : undefined,
        top_tags: Array.isArray(r.top_tags) ? r.top_tags.filter((x): x is string => typeof x === "string") : undefined,
        recommended_action: typeof r.recommended_action === "string" ? r.recommended_action : undefined,
      };
    })
    .filter((x): x is ReflectivePatternDTO => x != null && x.id.length > 0);
}

export type ReflectiveTensionDTO = {
  id: string;
  user_id: string;
  title: string;
  summary: string;
  negative_count: number;
  positive_count: number;
  status: string;
  last_seen: string;
  confidence?: number;
  evidence?: string[];
  top_tags?: string[];
  recommended_action?: string;
};

export async function listReflectiveTensions(
  token: string,
  instanceId: string,
  opts?: { limit?: number },
): Promise<ReflectiveTensionDTO[]> {
  const sp = new URLSearchParams();
  if (typeof opts?.limit === "number" && opts.limit > 0) sp.set("limit", String(Math.floor(opts.limit)));
  const qs = sp.toString();
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/reflective/tensions${qs ? `?${qs}` : ""}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = (await parseJson(res)) as { data?: { tensions?: unknown } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load tensions");
  }
  const raw = data.data?.tensions;
  const list = Array.isArray(raw) ? raw : [];
  return list
    .map((row): ReflectiveTensionDTO | null => {
      if (!row || typeof row !== "object") return null;
      const r = row as Record<string, unknown>;
      return {
        id: typeof r.id === "string" ? r.id : String(r.id ?? ""),
        user_id: typeof r.user_id === "string" ? r.user_id : "",
        title: typeof r.title === "string" ? r.title : "",
        summary: typeof r.summary === "string" ? r.summary : "",
        negative_count: typeof r.negative_count === "number" && !Number.isNaN(r.negative_count) ? r.negative_count : 0,
        positive_count: typeof r.positive_count === "number" && !Number.isNaN(r.positive_count) ? r.positive_count : 0,
        status: typeof r.status === "string" ? r.status : "",
        last_seen: typeof r.last_seen === "string" ? r.last_seen : new Date(0).toISOString(),
        confidence: typeof r.confidence === "number" && !Number.isNaN(r.confidence) ? r.confidence : undefined,
        evidence: Array.isArray(r.evidence) ? r.evidence.filter((x): x is string => typeof x === "string") : undefined,
        top_tags: Array.isArray(r.top_tags) ? r.top_tags.filter((x): x is string => typeof x === "string") : undefined,
        recommended_action: typeof r.recommended_action === "string" ? r.recommended_action : undefined,
      };
    })
    .filter((x): x is ReflectiveTensionDTO => x != null && x.id.length > 0);
}

export type ReflectiveActionLogDTO = {
  id: string;
  actor: string;
  action: string;
  payload: Record<string, unknown>;
  rationale: string;
  created_at: string;
};

export async function listReflectiveActionLog(
  token: string,
  instanceId: string,
  opts?: { limit?: number },
): Promise<ReflectiveActionLogDTO[]> {
  const sp = new URLSearchParams();
  if (typeof opts?.limit === "number" && opts.limit > 0) sp.set("limit", String(Math.floor(opts.limit)));
  const qs = sp.toString();
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/reflective/action-log${qs ? `?${qs}` : ""}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = (await parseJson(res)) as { data?: { entries?: unknown } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load reflective action log");
  }
  const raw = data.data?.entries;
  const list = Array.isArray(raw) ? raw : [];
  return list
    .map((row): ReflectiveActionLogDTO | null => {
      if (!row || typeof row !== "object") return null;
      const r = row as Record<string, unknown>;
      const payload =
        r.payload && typeof r.payload === "object" && !Array.isArray(r.payload)
          ? (r.payload as Record<string, unknown>)
          : {};
      return {
        id: typeof r.id === "string" ? r.id : String(r.id ?? ""),
        actor: typeof r.actor === "string" ? r.actor : "",
        action: typeof r.action === "string" ? r.action : "",
        payload,
        rationale: typeof r.rationale === "string" ? r.rationale : "",
        created_at: typeof r.created_at === "string" ? r.created_at : new Date(0).toISOString(),
      };
    })
    .filter((x): x is ReflectiveActionLogDTO => x != null && x.id.length > 0);
}

export type WikiHealthDTO = {
  coverage: number;
  purity: number;
  stale_ratio: number;
  segment_count: number;
  concept_count: number;
  source_count: number;
  stale_concept_count?: number;
  disputed_concept_count?: number;
};

export async function getWikiHealth(token: string, instanceId: string): Promise<WikiHealthDTO> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/wiki/health`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load wiki health");
  }
  const d = data.data;
  if (!d || typeof d !== "object") {
    return {
      coverage: 0,
      purity: 0,
      stale_ratio: 0,
      segment_count: 0,
      concept_count: 0,
      source_count: 0,
    };
  }
  const o = d as Record<string, unknown>;
  const num = (key: string) =>
    typeof o[key] === "number" && !Number.isNaN(o[key] as number) ? (o[key] as number) : 0;
  return {
    coverage: num("coverage"),
    purity: num("purity"),
    stale_ratio: num("stale_ratio"),
    segment_count: num("segment_count"),
    concept_count: num("concept_count"),
    source_count: num("source_count"),
    stale_concept_count:
      typeof o.stale_concept_count === "number" && !Number.isNaN(o.stale_concept_count as number)
        ? (o.stale_concept_count as number)
        : undefined,
    disputed_concept_count:
      typeof o.disputed_concept_count === "number" && !Number.isNaN(o.disputed_concept_count as number)
        ? (o.disputed_concept_count as number)
        : undefined,
  };
}

export type WikiSourceDTO = {
  id: string;
  title: string;
  user_scope?: string;
  segment_count: number;
  created_at: string;
};

export async function getWikiSources(token: string, instanceId: string): Promise<WikiSourceDTO[]> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/wiki/sources`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: { sources: WikiSourceDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not list wiki sources");
  }
  return data.data.sources;
}

export type WikiConceptDTO = {
  id: string;
  title: string;
  description: string;
  concept_type: string;
  state: string;
  confidence: number;
  source_id?: string;
  /** Wiki source document title (evidence lineage). */
  source_title?: string;
  created_at: string;
  updated_at: string;
};

export async function getWikiConcepts(token: string, instanceId: string, search?: string): Promise<WikiConceptDTO[]> {
  const q = search ? `?search=${encodeURIComponent(search)}` : "";
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/wiki/concepts${q}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: { concepts: WikiConceptDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not list concepts");
  }
  const concepts = data.data?.concepts;
  return Array.isArray(concepts) ? concepts : [];
}

export type WikiActionLogEntryDTO = {
  id: string;
  actor: string;
  action: string;
  target_kind: string;
  target_id?: string;
  payload: Record<string, unknown>;
  rationale: string;
  created_at: string;
};

export async function getWikiActionLog(token: string, instanceId: string): Promise<WikiActionLogEntryDTO[]> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/wiki/action-log`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: { entries: WikiActionLogEntryDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load action log");
  }
  const entries = data.data?.entries;
  return Array.isArray(entries) ? entries : [];
}

export type WikiProposalDTO = {
  id: string;
  proposal_type: string;
  status: string;
  payload: Record<string, unknown>;
  created_at: string;
  resolved_at?: string;
};

export async function getWikiProposals(token: string, instanceId: string, status?: string): Promise<WikiProposalDTO[]> {
  const q = status ? `?status=${encodeURIComponent(status)}` : "";
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/wiki/gardener/proposals${q}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: { proposals: WikiProposalDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load proposals");
  }
  const proposals = data.data?.proposals;
  return Array.isArray(proposals) ? proposals : [];
}

export async function getWikiRepairConcepts(token: string, instanceId: string): Promise<WikiConceptDTO[]> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/wiki/gardener/repair`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: { concepts: WikiConceptDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load repair concepts");
  }
  const concepts = data.data?.concepts;
  return Array.isArray(concepts) ? concepts : [];
}

export type WikiTriageResultDTO = {
  proposals_added: number;
  heuristic_added: number;
  llm_added: number;
  tokens_used: number;
};

export async function postWikiGardenerTriage(token: string, instanceId: string): Promise<WikiTriageResultDTO> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/wiki/gardener/triage`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: WikiTriageResultDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Triage failed");
  }
  return data.data;
}

export async function approveWikiProposal(token: string, instanceId: string, proposalId: string): Promise<void> {
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/wiki/gardener/proposals/${encodeURIComponent(proposalId)}/approve`,
    { method: "POST", headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Approve failed");
  }
}

export async function rejectWikiProposal(token: string, instanceId: string, proposalId: string): Promise<void> {
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/wiki/gardener/proposals/${encodeURIComponent(proposalId)}/reject`,
    { method: "POST", headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Reject failed");
  }
}

export async function dismissWikiProposal(token: string, instanceId: string, proposalId: string): Promise<void> {
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/wiki/gardener/proposals/${encodeURIComponent(proposalId)}/dismiss`,
    { method: "POST", headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Dismiss failed");
  }
}

export async function getWikiConcept(token: string, instanceId: string, conceptId: string): Promise<WikiConceptDTO> {
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/wiki/concepts/${encodeURIComponent(conceptId)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = (await parseJson(res)) as { data?: { concept?: WikiConceptDTO } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load concept");
  }
  const c = data.data?.concept;
  if (!c || typeof c !== "object") {
    throw new Error("Invalid concept response");
  }
  return c;
}

export async function patchWikiConcept(
  token: string,
  instanceId: string,
  conceptId: string,
  body: { state?: string; description?: string },
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/wiki/concepts/${encodeURIComponent(conceptId)}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Update failed");
  }
}

export async function patchInstance(
  token: string,
  instanceId: string,
  body: { config?: Record<string, unknown>; name?: string; status?: string },
): Promise<void> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not update instance");
  }
}

export type RAGSourceDTO = {
  id: string;
  instance_id: string;
  filename: string;
  byte_size: number;
  mime_type: string;
  embedding_model: string;
  tokens_total: number;
  chunk_count: number;
  created_at: string;
  content_hash?: string;
  external_key?: string;
  sync_status?: string;
  indexed_at?: string;
  content_updated_at?: string;
};

export type RAGSyncResultRow = {
  external_key: string;
  source_id?: string;
  action: string;
  chunks_added: number;
  tokens_consumed: number;
  error?: string;
};

export type RAGSyncSummary = {
  created: number;
  updated: number;
  skipped: number;
  deleted: number;
  tokens_consumed: number;
};

export async function syncRAGSources(
  token: string,
  instanceId: string,
  body: {
    sources: { external_key: string; filename?: string; content: string }[];
    user_id?: string;
    replace_missing?: boolean;
    delete_external_keys?: string[];
  },
): Promise<{ results: RAGSyncResultRow[]; summary: RAGSyncSummary }> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/sources/sync`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as {
    data?: { results?: RAGSyncResultRow[]; summary?: RAGSyncSummary };
  } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not sync sources");
  }
  return {
    results: data.data?.results ?? [],
    summary: data.data?.summary ?? { created: 0, updated: 0, skipped: 0, deleted: 0, tokens_consumed: 0 },
  };
}

export async function listSources(token: string, instanceId: string): Promise<RAGSourceDTO[]> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/sources`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: { sources: RAGSourceDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not list files");
  }
  return data.data.sources;
}

/** DELETE source by id — RAG file sources and Wiki sources use the same route. */
export async function deleteInstanceSource(
  token: string,
  instanceId: string,
  sourceId: string,
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/sources/${encodeURIComponent(sourceId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not delete document");
  }
}

/** @deprecated Prefer deleteInstanceSource — same behavior. */
export const deleteRagSource = deleteInstanceSource;

export type FileIngestResultDTO = {
  source_id: string;
  chunks_added: number;
  tokens_consumed: number;
  embedding_model: string;
  wiki_concepts_added?: number;
  wiki_extraction_note?: string;
  sync_action?: "created" | "updated" | "skipped";
};

/** Background file ingest task (server-side after S3 upload). */
export type FileIngestTaskDTO = {
  id: string;
  instance_id: string;
  instance_name: string;
  memory_type: string;
  object_key: string;
  filename: string;
  mime_type: string;
  byte_size: number;
  status: string;
  progress: number;
  stage: string;
  error_message?: string;
  user_id?: string | null;
  uploaded_by?: string | null;
  created_by?: string | null;
  initiated_by?: string | null;
  owner_type?: "user" | "organization";
  owner_id?: string;
  created_at: string;
  started_at?: string | null;
  completed_at?: string | null;
  result?: Record<string, unknown> | null;
};

export type FileIngestAsyncSubmitted = { async: true; task_id: string };

export type IngestInstanceFileOptions = {
  userId?: string;
  signal?: AbortSignal;
  /** Called during PUT to object storage (presigned path only). */
  onUploadProgress?: (loaded: number, total: number) => void;
  /** If true, return after server accepts async job (no polling). Presigned path only. */
  detach?: boolean;
  /** While polling ingest task (presigned + async). */
  onIngestProgress?: (task: FileIngestTaskDTO) => void;
};

function sleepMs(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function mapTaskResultToFileIngest(r: Record<string, unknown>): FileIngestResultDTO {
  return {
    source_id: typeof r.source_id === "string" ? r.source_id : "",
    chunks_added: typeof r.chunks_added === "number" ? r.chunks_added : Number(r.chunks_added ?? 0),
    tokens_consumed: typeof r.tokens_consumed === "number" ? r.tokens_consumed : Number(r.tokens_consumed ?? 0),
    embedding_model: typeof r.embedding_model === "string" ? r.embedding_model : String(r.embedding_model ?? ""),
    wiki_concepts_added:
      typeof r.wiki_concepts_added === "number" ? r.wiki_concepts_added : undefined,
    wiki_extraction_note:
      typeof r.wiki_extraction_note === "string" ? r.wiki_extraction_note : undefined,
    sync_action:
      r.sync_action === "created" || r.sync_action === "updated" || r.sync_action === "skipped"
        ? r.sync_action
        : undefined,
  };
}

async function pollFileIngestTaskUntilDone(
  token: string,
  taskId: string,
  opts?: { signal?: AbortSignal; onIngestProgress?: (task: FileIngestTaskDTO) => void },
): Promise<FileIngestResultDTO> {
  const interval = 900;
  while (true) {
    if (opts?.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const task = await getFileIngestTaskRequest(token, taskId);
    opts?.onIngestProgress?.(task);
    if (task.status === "completed") {
      const raw = task.result;
      if (raw && typeof raw === "object") {
        return mapTaskResultToFileIngest(raw as Record<string, unknown>);
      }
      throw new Error("Ingest completed without result payload");
    }
    if (task.status === "failed") {
      throw new Error(task.error_message?.trim() || "File ingest failed");
    }
    if (task.status === "cancelled") {
      throw new DOMException("File processing was cancelled", "AbortError");
    }
    await sleepMs(interval);
  }
}

export async function getFileIngestTaskRequest(token: string, taskId: string): Promise<FileIngestTaskDTO> {
  const res = await fetch(`${API_BASE}/files/ingest-tasks/${encodeURIComponent(taskId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: FileIngestTaskDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load ingest task");
  }
  const row = data.data;
  if (!row || typeof row !== "object") {
    throw new Error("Invalid ingest task response");
  }
  return row;
}

export async function deleteOrganizationStoredFileRequest(token: string, fileId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok && res.status !== 204) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not delete file");
  }
}

export async function deleteStoredFileInWorkspaceRequest(token: string, fileId: string, organizationId?: string): Promise<void> {
  if (organizationId) {
    await deleteOrganizationStoredFileRequest(token, fileId);
    return;
  }
  await deleteStoredFileRequest(token, fileId);
}

export async function listActiveFileIngestTasksRequest(token: string): Promise<FileIngestTaskDTO[]> {
  const res = await fetch(`${API_BASE}/files/ingest-tasks?active=1`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: { tasks?: FileIngestTaskDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not list ingest tasks");
  }
  const tasks = data.data?.tasks;
  return Array.isArray(tasks) ? tasks : [];
}

export type ListFileIngestTasksOptions = {
  active?: boolean | "all";
  status?: string;
  search?: string;
  limit?: number;
};

export async function listFileIngestTasksRequest(
  token: string,
  options: ListFileIngestTasksOptions = {},
): Promise<FileIngestTaskDTO[]> {
  const params = new URLSearchParams();
  if (typeof options.active === "boolean") {
    params.set("active", options.active ? "1" : "0");
  } else if (options.active === "all") {
    params.set("active", "all");
  }
  if (typeof options.status === "string" && options.status.trim() !== "") {
    params.set("status", options.status.trim());
  }
  if (typeof options.search === "string" && options.search.trim() !== "") {
    params.set("search", options.search.trim());
  }
  if (typeof options.limit === "number" && Number.isFinite(options.limit) && options.limit > 0) {
    params.set("limit", String(Math.floor(options.limit)));
  }
  const query = params.toString();
  const res = await fetch(`${API_BASE}/files/ingest-tasks${query ? `?${query}` : ""}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: { tasks?: FileIngestTaskDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not list ingest tasks");
  }
  const tasks = data.data?.tasks;
  return Array.isArray(tasks) ? tasks : [];
}

export async function cancelFileIngestTaskRequest(token: string, taskId: string): Promise<FileIngestTaskDTO> {
  const res = await fetch(`${API_BASE}/files/ingest-tasks/${encodeURIComponent(taskId)}/cancel`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: FileIngestTaskDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not cancel ingest task");
  }
  if (!data.data || typeof data.data !== "object") {
    throw new Error("Invalid cancel task response");
  }
  return data.data;
}

export async function retryFileIngestTaskRequest(token: string, taskId: string): Promise<FileIngestTaskDTO> {
  const res = await fetch(`${API_BASE}/files/ingest-tasks/${encodeURIComponent(taskId)}/retry`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: FileIngestTaskDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not retry ingest task");
  }
  if (!data.data || typeof data.data !== "object") {
    throw new Error("Invalid retry task response");
  }
  return data.data;
}

export type WebhookDTO = {
  id: string;
  owner_type?: "user" | "organization";
  owner_id?: string;
  created_by?: string | null;
  url: string;
  events: string[];
  instance_id?: string | null;
  agent_id?: string | null;
  enabled: boolean;
  consecutive_failures: number;
  created_at: string;
  updated_at: string;
  stats?: {
    deliveries_today: number;
    deliveries_7d: number;
    success_rate_7d: number;
  };
};

export type WebhookDeliveryDTO = {
  id: number;
  event: string;
  payload: unknown;
  response_status?: number | null;
  response_body?: string | null;
  attempts: number;
  status: string;
  duration_ms: number;
  error_text?: string | null;
  created_at: string;
};

export async function listWebhooksRequest(token: string): Promise<WebhookDTO[]> {
  const res = await fetch(`${API_BASE}/webhooks`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: { webhooks?: WebhookDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load webhooks");
  }
  const rows = data.data?.webhooks;
  return Array.isArray(rows) ? rows : [];
}

export async function createWebhookRequest(
  token: string,
  body: {
    url: string;
    events: string[];
    instance_id?: string;
    agent_id?: string;
    enabled?: boolean;
  },
): Promise<{ id: string; secret: string }> {
  const res = await fetch(`${API_BASE}/webhooks`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: { id?: string; secret?: string } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not create webhook");
  }
  const id = data.data?.id;
  const secret = data.data?.secret;
  if (!id || !secret) {
    throw new Error("Invalid create webhook response");
  }
  return { id, secret };
}

export async function patchWebhookRequest(
  token: string,
  id: string,
  body: {
    url?: string;
    events?: string[];
    instance_id?: string;
    agent_id?: string;
    enabled?: boolean;
    rotate_secret?: boolean;
  },
): Promise<{ secret?: string }> {
  const res = await fetch(`${API_BASE}/webhooks/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: { secret?: string } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not update webhook");
  }
  return { secret: data.data?.secret };
}

export async function deleteWebhookRequest(token: string, id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/webhooks/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not delete webhook");
  }
}

export async function testWebhookRequest(
  token: string,
  id: string,
  event: string,
): Promise<{
  delivery_status: string;
  response_status?: number | null;
  response_body?: string | null;
  error_text?: string | null;
  duration_ms: number;
}> {
  const res = await fetch(`${API_BASE}/webhooks/${encodeURIComponent(id)}/test`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ event }),
  });
  const data = (await parseJson(res)) as {
    data?: {
      delivery_status?: string;
      response_status?: number | null;
      response_body?: string | null;
      error_text?: string | null;
      duration_ms?: number;
    };
  } & Partial<ApiErrBody>;
  if (!res.ok && res.status !== 502) {
    throw new Error(data.error?.message ?? "Could not test webhook");
  }
  const d = data.data;
  if (!d?.delivery_status) {
    throw new Error("Invalid webhook test response");
  }
  return {
    delivery_status: d.delivery_status,
    response_status: d.response_status,
    response_body: d.response_body,
    error_text: d.error_text,
    duration_ms: typeof d.duration_ms === "number" ? d.duration_ms : 0,
  };
}

export async function listWebhookDeliveriesRequest(
  token: string,
  id: string,
  limit = 20,
): Promise<WebhookDeliveryDTO[]> {
  const res = await fetch(`${API_BASE}/webhooks/${encodeURIComponent(id)}/deliveries?limit=${Math.max(1, Math.min(limit, 100))}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: { deliveries?: WebhookDeliveryDTO[] } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load deliveries");
  }
  const rows = data.data?.deliveries;
  return Array.isArray(rows) ? rows : [];
}

function putFileXHR(
  url: string,
  file: File,
  headerPairs: [string, string][],
  opts?: { signal?: AbortSignal; onProgress?: (loaded: number, total: number) => void },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [k, v] of headerPairs) {
      // Host is browser-controlled and must be derived from the request URL.
      if (k.toLowerCase() === "host" || k.toLowerCase() === "content-length") continue;
      xhr.setRequestHeader(k, v);
    }
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && opts?.onProgress) {
        opts.onProgress(ev.loaded, ev.total);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(`Upload to object storage failed (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("Upload to object storage failed"));
    xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    const onAbort = () => xhr.abort();
    if (opts?.signal) {
      if (opts.signal.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      opts.signal.addEventListener("abort", onAbort, { once: true });
    }
    xhr.send(file);
  });
}

function uploadRelayURL(path: string): string {
  const base = API_BASE.startsWith("http") ? API_BASE : window.location.origin;
  return new URL(path, base).toString();
}

function uploadRelayHeaders(token: string): [string, string][] {
  const headers: [string, string][] = [["Authorization", `Bearer ${token}`]];
  const organizationID = workspaceOrganizationID();
  if (organizationID) headers.push(["X-Organization-ID", organizationID]);
  return headers;
}

export async function ingestInstanceFile(
  token: string,
  instanceId: string,
  file: File,
  options: IngestInstanceFileOptions & { detach: true },
): Promise<FileIngestAsyncSubmitted>;
export async function ingestInstanceFile(
  token: string,
  instanceId: string,
  file: File,
  options?: IngestInstanceFileOptions & { detach?: false },
): Promise<FileIngestResultDTO>;
export async function ingestInstanceFile(
  token: string,
  instanceId: string,
  file: File,
  options?: IngestInstanceFileOptions & { detach?: boolean },
): Promise<FileIngestResultDTO | FileIngestAsyncSubmitted> {
  const userId = options?.userId;
  const signal = options?.signal;
  const onUploadProgress = options?.onUploadProgress;
  const detach = options?.detach === true;
  const onIngestProgress = options?.onIngestProgress;
  const mime = file.type && file.type.length > 0 ? file.type : "application/octet-stream";
  const presRes = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/ingest-file/presign`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ filename: file.name, content_type: mime, byte_size: file.size }),
    signal,
  });
  const presData = (await parseJson(presRes)) as {
    data?: { object_key: string; upload_url: string; headers: Record<string, string> };
  } & Partial<ApiErrBody>;

  if (presRes.ok && presData.data?.upload_url && presData.data.object_key) {
    const { object_key, upload_url, headers: signedHeaders } = presData.data;
    const putHeaders = new Headers();
    for (const [k, v] of Object.entries(signedHeaders ?? {})) {
      if (v) putHeaders.set(k, v);
    }
    if (!putHeaders.has("Content-Type")) {
      putHeaders.set("Content-Type", mime);
    }
    const headerPairs: [string, string][] = [];
    putHeaders.forEach((v, k) => {
      headerPairs.push([k, v]);
    });
    headerPairs.push(...uploadRelayHeaders(token));

    if (onUploadProgress && file.size > 0) {
      onUploadProgress(0, file.size);
    }
    await putFileXHR(uploadRelayURL(upload_url), file, headerPairs, {
      signal,
      onProgress: onUploadProgress,
    });
    if (onUploadProgress && file.size > 0) {
      onUploadProgress(file.size, file.size);
    }

    const completeRes = await fetch(
      `${API_BASE}/instances/${encodeURIComponent(instanceId)}/ingest-file/complete?async=1`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          object_key,
          filename: file.name,
          mime_type: mime,
          ...(userId ? { user_id: userId } : {}),
        }),
        signal,
      },
    );
    const completeData = (await parseJson(completeRes)) as {
      data?: FileIngestResultDTO & { task_id?: string; status?: string };
    } & Partial<ApiErrBody>;

    if (completeRes.status === 202 && completeData.data?.task_id) {
      if (detach) {
        return { async: true, task_id: completeData.data.task_id };
      }
      return await pollFileIngestTaskUntilDone(token, completeData.data.task_id, {
        signal,
        onIngestProgress,
      });
    }

    if (!completeRes.ok) {
      throw new Error(completeData.error?.message ?? "File ingest failed after upload");
    }
    const d = completeData.data;
    if (d && typeof d.chunks_added === "number") {
      return d as FileIngestResultDTO;
    }
    throw new Error(completeData.error?.message ?? "File ingest failed after upload");
  }

  if (!presRes.ok && presData.error?.code !== "STORAGE_NOT_CONFIGURED") {
    throw new Error(presData.error?.message ?? "Could not prepare upload");
  }

  const fd = new FormData();
  fd.append("file", file);
  if (userId) {
    fd.append("user_id", userId);
  }
  if (detach) {
    throw new Error("Detach mode requires object storage (presigned upload).");
  }
  if (onUploadProgress && file.size > 0) {
    onUploadProgress(0, file.size);
  }
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/ingest-file`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: fd,
    signal,
  });
  const data = (await parseJson(res)) as { data: FileIngestResultDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "File ingest failed");
  }
  if (onUploadProgress && file.size > 0) {
    onUploadProgress(file.size, file.size);
  }
  return data.data;
}

export async function uploadFileToLibrary(
  token: string,
  file: File,
  options?: { signal?: AbortSignal; onUploadProgress?: (loaded: number, total: number) => void },
): Promise<{ file_id: string; status: string }> {
  const signal = options?.signal;
  const onUploadProgress = options?.onUploadProgress;
  const mime = file.type && file.type.length > 0 ? file.type : "application/octet-stream";
  const prep = await uploadLibraryFilePresignRequest(token, {
    filename: file.name,
    content_type: mime,
    byte_size: file.size,
  });
  const putHeaders = new Headers();
  for (const [k, v] of Object.entries(prep.headers ?? {})) {
    if (v) putHeaders.set(k, v);
  }
  if (!putHeaders.has("Content-Type")) {
    putHeaders.set("Content-Type", mime);
  }
  const headerPairs: [string, string][] = [];
  putHeaders.forEach((v, k) => headerPairs.push([k, v]));
  headerPairs.push(...uploadRelayHeaders(token));
  if (onUploadProgress && file.size > 0) onUploadProgress(0, file.size);
  await putFileXHR(uploadRelayURL(prep.upload_url), file, headerPairs, {
    signal,
    onProgress: onUploadProgress,
  });
  if (onUploadProgress && file.size > 0) onUploadProgress(file.size, file.size);
  return await uploadLibraryFileCompleteRequest(token, {
    object_key: prep.object_key,
    filename: file.name,
    mime_type: mime,
  });
}

export type StoredFilesOverviewDTO = {
  total_files: number;
  total_bytes: number;
  original_bytes?: number;
  derived_bytes?: number;
  instance_count: number;
  object_storage_enabled: boolean;
  workspace_type?: "user" | "organization";
  workspace_id?: string;
  can_manage?: boolean;
  actor_id?: string;
  by_type: { category: string; bytes: number }[];
  by_instance: { instance_id: string; instance_name: string; memory_type: string; bytes: number }[];
};

export type StoredFileDTO = {
  id: string;
  instance_id: string | null;
  instance_name: string;
  memory_type: string;
  filename: string;
  mime_type: string;
  format: string;
  byte_size: number;
  object_key: string;
  uploaded_by?: string | null;
  rag_source_id: string | null;
  wiki_source_id: string | null;
  primary_source_id: string;
  tokens_rag_total: number | null;
  attached_count: number;
  attachments: Array<{
    instance_id: string;
    instance_name: string;
    memory_type: string;
    rag_source_id: string | null;
    wiki_source_id: string | null;
  }>;
  status: string;
  converter: string;
  created_at: string;
};

export async function uploadLibraryFilePresignRequest(
  token: string,
  payload: { filename: string; content_type: string; byte_size: number },
): Promise<{ object_key: string; upload_url: string; headers: Record<string, string> }> {
  const res = await fetch(`${API_BASE}/files/upload/presign`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await parseJson(res)) as {
    data?: { object_key: string; upload_url: string; headers: Record<string, string> };
  } & Partial<ApiErrBody>;
  if (!res.ok || !data.data?.upload_url || !data.data.object_key) {
    throw new Error(data.error?.message ?? "Could not prepare upload");
  }
  return data.data;
}

export async function uploadLibraryFileCompleteRequest(
  token: string,
  payload: { object_key: string; filename: string; mime_type: string },
): Promise<{ file_id: string; status: string }> {
  const res = await fetch(`${API_BASE}/files/upload/complete`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await parseJson(res)) as { data?: { file_id: string; status: string } } & Partial<ApiErrBody>;
  if (!res.ok || !data.data?.file_id) {
    throw new Error(data.error?.message ?? "Could not finalize upload");
  }
  return data.data;
}

export async function attachStoredFileRequest(
  token: string,
  fileId: string,
  payload: { instance_id: string; user_id?: string },
): Promise<{ reused_vectors: boolean; source_id: string; chunks_added: number; tokens_consumed: number }> {
  const res = await fetch(`${API_BASE}/files/${encodeURIComponent(fileId)}/attach`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await parseJson(res)) as {
    data?: { reused_vectors: boolean; source_id: string; chunks_added: number; tokens_consumed: number };
  } & Partial<ApiErrBody>;
  if (!res.ok || !data.data) {
    throw new Error(data.error?.message ?? "Could not attach file");
  }
  return data.data;
}

export async function storedFilesOverviewRequest(token: string): Promise<StoredFilesOverviewDTO> {
  const res = await fetch(`${API_BASE}/files/overview`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: StoredFilesOverviewDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load files overview");
  }
  const payload = data.data;
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid files overview response");
  }
  const byType = Array.isArray(payload.by_type) ? payload.by_type : [];
  const byInstance = Array.isArray(payload.by_instance) ? payload.by_instance : [];
  return { ...payload, by_type: byType, by_instance: byInstance };
}

export type StoredFilesListMeta = { total: number; page: number; per_page: number };

export async function listStoredFilesRequest(
  token: string,
  params: {
    page?: number;
    per_page?: number;
    q?: string;
    sort?: string;
    instance_id?: string;
    category?: string;
  },
): Promise<{ files: StoredFileDTO[]; meta: StoredFilesListMeta }> {
  const sp = new URLSearchParams();
  if (params.page != null) sp.set("page", String(params.page));
  if (params.per_page != null) sp.set("per_page", String(params.per_page));
  if (params.q) sp.set("q", params.q);
  if (params.sort) sp.set("sort", params.sort);
  if (params.instance_id) sp.set("instance_id", params.instance_id);
  if (params.category) sp.set("category", params.category);
  const qs = sp.toString();
  const res = await fetch(`${API_BASE}/files${qs ? `?${qs}` : ""}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as {
    data?: { files: StoredFileDTO[]; meta: StoredFilesListMeta };
  } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load files");
  }
  if (!data.data?.files || !data.data.meta) {
    throw new Error("Invalid files response");
  }
  const meta = data.data.meta;
  const total = typeof meta.total === "number" ? meta.total : Number(meta.total) || 0;
  const page = typeof meta.page === "number" ? meta.page : Number(meta.page) || 1;
  const per_page = typeof meta.per_page === "number" ? meta.per_page : Number(meta.per_page) || 20;
  return {
    files: data.data.files,
    meta: { total, page, per_page },
  };
}

export async function deleteStoredFileRequest(token: string, fileId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok && res.status !== 204) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not delete file");
  }
}

export async function bulkDeleteStoredFilesRequest(token: string, ids: string[]): Promise<{ deleted: number }> {
  const res = await fetch(`${API_BASE}/files/bulk-delete`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ids }),
  });
  const data = (await parseJson(res)) as { data?: { deleted: number } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not delete files");
  }
  return { deleted: data.data?.deleted ?? 0 };
}

export async function storedFileDownloadUrlRequest(token: string, fileId: string): Promise<string> {
  const res = await fetch(`${API_BASE}/files/${encodeURIComponent(fileId)}/download-url`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: { url: string } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not get download URL");
  }
  if (!data.data?.url) {
    throw new Error("Missing download URL");
  }
  return data.data.url;
}

export type SourceChunkDTO = {
  id: string;
  content: string;
  token_estimate: number;
  created_at: string;
  ordinal: number;
  embedding: number[] | null;
};

export async function listSourceChunks(
  token: string,
  instanceId: string,
  sourceId: string,
  limit = 20,
  offset = 0,
): Promise<{ chunks: SourceChunkDTO[]; total: number }> {
  const path = `${API_BASE}/instances/${encodeURIComponent(instanceId)}/sources/${encodeURIComponent(sourceId)}/chunks?limit=${limit}&offset=${offset}`;
  const res = await fetch(path, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: { chunks: SourceChunkDTO[]; total: number } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load chunks");
  }
  return { chunks: data.data.chunks, total: data.data.total };
}

export async function deleteInstanceChunk(
  token: string,
  instanceId: string,
  chunkId: string,
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/chunks/${encodeURIComponent(chunkId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not delete chunk");
  }
}

// --- Working memory (session key-value)

export type WorkingStatsDTO = {
  sessions_total: number;
  sessions_active: number;
  keys_total: number;
  default_ttl_minutes: number;
  default_ttl_label: string;
  max_ttl_label: string;
  hit_rate_pct?: number | null;
  storage_used_bytes: number;
  max_storage_mb: number;
};

export type WorkingSessionRowDTO = {
  session_id: string;
  scope_user_id: string;
  key_count: number;
  last_active_at: string;
  status: string;
};

export type WorkingKeyRowDTO = {
  key: string;
  value: unknown;
  expires_at?: string | null;
  is_core: boolean;
  scope_user_id: string;
};

export async function getWorkingStats(token: string, instanceId: string): Promise<WorkingStatsDTO> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/working/stats`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: unknown } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load stats");
  }
  const d = data.data;
  if (!d || typeof d !== "object") {
    return {
      sessions_total: 0,
      sessions_active: 0,
      keys_total: 0,
      default_ttl_minutes: 0,
      default_ttl_label: "—",
      max_ttl_label: "—",
      hit_rate_pct: null,
      storage_used_bytes: 0,
      max_storage_mb: 0,
    };
  }
  const o = d as Record<string, unknown>;
  const num = (key: string) =>
    typeof o[key] === "number" && !Number.isNaN(o[key] as number) ? (o[key] as number) : 0;
  const str = (key: string, fb: string) => (typeof o[key] === "string" ? (o[key] as string) : fb);
  return {
    sessions_total: num("sessions_total"),
    sessions_active: num("sessions_active"),
    keys_total: num("keys_total"),
    default_ttl_minutes: num("default_ttl_minutes"),
    default_ttl_label: str("default_ttl_label", "—"),
    max_ttl_label: str("max_ttl_label", "—"),
    hit_rate_pct: typeof o.hit_rate_pct === "number" && !Number.isNaN(o.hit_rate_pct as number) ? o.hit_rate_pct : null,
    storage_used_bytes: num("storage_used_bytes"),
    max_storage_mb: num("max_storage_mb"),
  };
}

export async function listWorkingSessions(
  token: string,
  instanceId: string,
  opts?: { q?: string; filter?: "active" | "all" },
): Promise<WorkingSessionRowDTO[]> {
  const p = new URLSearchParams();
  if (opts?.q) p.set("q", opts.q);
  if (opts?.filter) p.set("filter", opts.filter);
  const qs = p.toString();
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/working/sessions${qs ? `?${qs}` : ""}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = (await parseJson(res)) as { data?: { sessions?: unknown } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not list sessions");
  }
  const rows = data.data?.sessions;
  return Array.isArray(rows) ? (rows as WorkingSessionRowDTO[]) : [];
}

export async function listWorkingKeys(
  token: string,
  instanceId: string,
  sessionId: string,
  keyPrefix?: string,
): Promise<WorkingKeyRowDTO[]> {
  const p = new URLSearchParams();
  if (keyPrefix) p.set("key_prefix", keyPrefix);
  const qs = p.toString();
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/working/sessions/${encodeURIComponent(sessionId)}/keys${qs ? `?${qs}` : ""}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const data = (await parseJson(res)) as { data?: { keys?: unknown } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not list keys");
  }
  const rows = data.data?.keys;
  return Array.isArray(rows) ? (rows as WorkingKeyRowDTO[]) : [];
}

export async function putWorkingKey(
  token: string,
  instanceId: string,
  sessionId: string,
  key: string,
  body: { value: unknown; ttl_seconds?: number | null; scope_user_id?: string | null },
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/working/sessions/${encodeURIComponent(sessionId)}/keys/${encodeURIComponent(key)}`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        value: body.value,
        ttl_seconds: body.ttl_seconds ?? undefined,
        scope_user_id: body.scope_user_id ?? undefined,
      }),
    },
  );
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not save key");
  }
}

export async function deleteWorkingKey(
  token: string,
  instanceId: string,
  sessionId: string,
  key: string,
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/instances/${encodeURIComponent(instanceId)}/working/sessions/${encodeURIComponent(sessionId)}/keys/${encodeURIComponent(key)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not delete key");
  }
}

export async function flushWorkingExpired(token: string, instanceId: string): Promise<number> {
  const res = await fetch(`${API_BASE}/instances/${encodeURIComponent(instanceId)}/working/flush-expired`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data: { deleted: number } } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Flush failed");
  }
  return data.data.deleted;
}

export type MCPToolDTO = {
  name: string;
  kind: "standard" | "self_edit";
  description: string;
};

export type MCPConnectOverviewDTO = {
  mcp_available: boolean;
  plan_slug: string;
  workspace_type: "user" | "organization";
  workspace_id: string;
  key_requires_header: boolean;
  target_type: "agent" | "instance";
  target_id: string;
  target_name: string;
  self_editing: boolean;
  key_prefix: string;
  http_url: string;
  sse_url: string;
  reachable: boolean;
  tools: MCPToolDTO[];
};

export type MCPConnectionTestDTO = {
  connection_id: string;
  connected: boolean;
  latency_ms: number;
  tools_count: number;
  status_text: string;
  checked_at: string;
};

export type MCPConnectionDTO = {
  id: string;
  client_name: string;
  transport: "http" | "sse";
  target_type: "agent" | "instance";
  target_id: string;
  target_name: string;
  key_prefix: string;
  status: "active" | "revoked";
  created_at: string;
  updated_at: string;
  last_call_at?: string;
  calls_today: number;
  calls_total: number;
};

export type MCPCallLogDTO = {
  id: number;
  time: string;
  tool_name: string;
  client_name: string;
  duration_ms: number;
  status_code: number;
  error?: string;
  target_type: "agent" | "instance";
  target_id: string;
  connection_id?: string;
};

export async function getMCPConnectOverview(
  token: string,
  targetType: "agent" | "instance",
  targetID: string,
  organizationID?: string,
): Promise<MCPConnectOverviewDTO> {
  const qs = new URLSearchParams({ target_type: targetType, target_id: targetID });
  if (organizationID) qs.set("organization_id", organizationID);
  const res = await fetch(`${API_BASE}/mcp-connect/overview?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: MCPConnectOverviewDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load MCP overview");
  }
  if (!data.data) {
    throw new Error("Invalid MCP overview response");
  }
  return data.data;
}

export async function testMCPConnect(
  token: string,
  body: {
    target_type: "agent" | "instance";
    target_id: string;
    organization_id?: string;
    client_name: string;
    transport: "http" | "sse";
  },
): Promise<MCPConnectionTestDTO> {
  const res = await fetch(`${API_BASE}/mcp-connect/test`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await parseJson(res)) as { data?: MCPConnectionTestDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not test MCP endpoint");
  }
  if (!data.data) {
    throw new Error("Invalid MCP test response");
  }
  return data.data;
}

export async function listMCPConnections(
  token: string,
  targetType?: "agent" | "instance",
  targetID?: string,
  organizationID?: string,
): Promise<MCPConnectionDTO[]> {
  const qs = new URLSearchParams();
  if (targetType) qs.set("target_type", targetType);
  if (targetID) qs.set("target_id", targetID);
  if (organizationID) qs.set("organization_id", organizationID);
  const res = await fetch(`${API_BASE}/mcp-connect/connections${qs.size ? `?${qs.toString()}` : ""}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: MCPConnectionDTO[] } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load MCP connections");
  }
  return Array.isArray(data.data) ? data.data : [];
}

export async function revokeMCPConnection(token: string, connectionID: string, organizationID?: string): Promise<void> {
  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (organizationID) headers.set("X-Organization-ID", organizationID);
  const res = await fetch(`${API_BASE}/mcp-connect/connections/${encodeURIComponent(connectionID)}/revoke`, {
    method: "POST",
    headers,
  });
  if (!res.ok) {
    const data = (await parseJson(res)) as Partial<ApiErrBody>;
    throw new Error(data.error?.message ?? "Could not revoke connection");
  }
}

export async function listMCPCallLogs(
  token: string,
  params: {
    targetType?: "agent" | "instance";
    targetID?: string;
    tool?: string;
    limit?: number;
    organizationID?: string;
  },
): Promise<MCPCallLogDTO[]> {
  const qs = new URLSearchParams();
  if (params.targetType) qs.set("target_type", params.targetType);
  if (params.targetID) qs.set("target_id", params.targetID);
  if (params.tool) qs.set("tool", params.tool);
  if (params.limit) qs.set("limit", String(params.limit));
  if (params.organizationID) qs.set("organization_id", params.organizationID);
  const res = await fetch(`${API_BASE}/mcp-connect/logs${qs.size ? `?${qs.toString()}` : ""}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: MCPCallLogDTO[] } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load MCP call log");
  }
  return Array.isArray(data.data) ? data.data : [];
}

export type PageHelpResolvedDTO = {
  path: string;
  found: boolean;
  article?: {
    id: string;
    slug: string;
    title: string;
    locale: string;
    content_html: string;
    updated_at: string;
  };
  assignment?: {
    id: string;
    match_type: "exact" | "template" | "prefix" | "global";
    route_pattern: string;
    audience: "user" | "superadmin" | "both";
    priority: number;
  };
};

export async function resolvePageHelp(token: string, path: string, locale?: string): Promise<PageHelpResolvedDTO> {
  const qs = new URLSearchParams();
  qs.set("path", path);
  if (locale && locale.trim() !== "") {
    qs.set("locale", locale.trim());
  }
  const res = await fetch(`${API_BASE}/help/resolve?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await parseJson(res)) as { data?: PageHelpResolvedDTO } & Partial<ApiErrBody>;
  if (!res.ok) {
    throw new Error(data.error?.message ?? "Could not load page help");
  }
  if (!data.data) {
    throw new Error("Invalid page help response");
  }
  return data.data;
}
