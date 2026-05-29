import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectCreateRequest, type SubjectListParams, type SubjectPatch, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-glpi";
const VERSION = "0.1.0";
const SUBJECT_KIND = "glpi.ticket";

type NativeId = number | string;

interface Config {
  baseUrl: string;
  userToken: string;
  appToken?: string;
  query?: string;
  entityId?: NativeId;
  categoryId?: NativeId;
  statusMap: Record<SubjectStatus, NativeId>;
  priorityMap: {
    high: NativeId;
    medium: NativeId;
    low: NativeId;
  };
}

interface Session {
  session_token: string;
}

interface GlpiTicket {
  id: number;
  name?: string;
  content?: string;
  status?: number | string;
  urgency?: number | string;
  impact?: number | string;
  priority?: number | string;
  type?: number | string;
  date?: string;
  date_creation?: string;
  date_mod?: string;
  solvedate?: string | null;
  closedate?: string | null;
  time_to_resolve?: string | null;
  users_id_recipient?: number | string;
  users_id_lastupdater?: number | string;
  users_id_assign?: number | string;
  groups_id_assign?: number | string;
  itilcategories_id?: number | string;
  entities_id?: number | string;
  requesttypes_id?: number | string;
  is_deleted?: number | boolean;
  links?: Array<{ rel?: string; href?: string }>;
  [key: string]: unknown;
}

type ListResponse = GlpiTicket[];

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function idValue(value: unknown): NativeId | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : trimmed;
}

function nullableIdValue(value: unknown): NativeId | null | undefined {
  return value === null ? null : idValue(value);
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.replace(/\/+$/, "");
  if (/\/(?:apirest\.php|api)$/i.test(trimmed)) return trimmed;
  return `${trimmed}/apirest.php`;
}

function readConfig(): Config {
  const baseUrl = optionalEnv("GLPI_BASE_URL");
  const userToken = optionalEnv("GLPI_USER_TOKEN");
  if (!baseUrl) throw new Error("GLPI_BASE_URL is required");
  if (!userToken) throw new Error("GLPI_USER_TOKEN is required");
  return {
    baseUrl: normalizeBaseUrl(baseUrl),
    userToken,
    appToken: optionalEnv("GLPI_APP_TOKEN"),
    query: optionalEnv("GLPI_QUERY"),
    entityId: idValue(optionalEnv("GLPI_ENTITY_ID")),
    categoryId: idValue(optionalEnv("GLPI_CATEGORY_ID")),
    statusMap: {
      ready: idValue(optionalEnv("GLPI_READY_STATUS_ID")) ?? 1,
      "in-progress": idValue(optionalEnv("GLPI_IN_PROGRESS_STATUS_ID")) ?? 2,
      blocked: idValue(optionalEnv("GLPI_BLOCKED_STATUS_ID")) ?? 4,
      done: idValue(optionalEnv("GLPI_DONE_STATUS_ID")) ?? 5,
      cancelled: idValue(optionalEnv("GLPI_CANCELLED_STATUS_ID")) ?? 6,
    },
    priorityMap: {
      high: idValue(optionalEnv("GLPI_HIGH_PRIORITY_ID")) ?? 5,
      medium: idValue(optionalEnv("GLPI_MEDIUM_PRIORITY_ID")) ?? 3,
      low: idValue(optionalEnv("GLPI_LOW_PRIORITY_ID")) ?? 2,
    },
  };
}

function ticketId(id: number | string): string {
  return `${SUBJECT_KIND}:${id}`;
}

function parseTicketId(id: string): string {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  if (/^\d+$/.test(raw)) return raw;
  throw new Error(`expected id '${SUBJECT_KIND}:<ticket-id>', got '${id}'`);
}

function toIso(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : undefined;
}

function sameId(actual: unknown, expected: NativeId | undefined): boolean {
  return expected !== undefined && actual !== undefined && String(actual) === String(expected);
}

function statusName(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const raw = String(value);
  const map: Record<string, string> = {
    "1": "New",
    "2": "Processing assigned",
    "3": "Processing planned",
    "4": "Pending",
    "5": "Solved",
    "6": "Closed",
  };
  return map[raw] ?? raw;
}

function statusFromTicket(config: Config, ticket: GlpiTicket): SubjectStatus {
  const status = ticket.status;
  const lower = (statusName(status) ?? "").toLowerCase();
  if (sameId(status, config.statusMap.blocked) || lower.includes("pending") || lower.includes("hold")) return "blocked";
  if (sameId(status, config.statusMap.cancelled) || lower.includes("closed") || lower.includes("cancel")) return "cancelled";
  if (sameId(status, config.statusMap.done) || lower.includes("solved") || lower.includes("resolved")) return "done";
  if (sameId(status, config.statusMap["in-progress"]) || lower.includes("processing") || lower.includes("assigned") || lower.includes("planned")) return "in-progress";
  if (sameId(status, config.statusMap.ready) || lower.includes("new")) return "ready";
  return ticket.users_id_assign ? "in-progress" : "ready";
}

function nativeStatusFor(config: Config, status: SubjectStatus | undefined): NativeId | undefined {
  return status ? config.statusMap[status] : undefined;
}

function priorityFromTicket(config: Config, ticket: GlpiTicket): number | undefined {
  const priority = ticket.priority;
  const raw = typeof priority === "string" ? priority.toLowerCase() : "";
  if (sameId(priority, config.priorityMap.high) || raw.includes("high") || raw.includes("major") || Number(priority) >= 5) return 1;
  if (sameId(priority, config.priorityMap.medium) || raw.includes("medium") || raw.includes("normal") || Number(priority) === 3 || Number(priority) === 4) return 3;
  if (sameId(priority, config.priorityMap.low) || raw.includes("low") || Number(priority) <= 2) return 5;
  return undefined;
}

function nativePriorityFor(config: Config, priority: number | undefined): NativeId | undefined {
  if (priority === undefined) return undefined;
  if (priority <= 2) return config.priorityMap.high;
  if (priority <= 4) return config.priorityMap.medium;
  return config.priorityMap.low;
}

function assigneeFromTicket(ticket: GlpiTicket): string | undefined {
  const value = ticket.users_id_assign ?? ticket.groups_id_assign;
  return value === undefined || value === null ? undefined : String(value);
}

function labelsFromTicket(ticket: GlpiTicket): string[] {
  const labels = new Set<string>();
  for (const value of [
    statusName(ticket.status),
    ticket.priority === undefined ? undefined : `priority:${ticket.priority}`,
    ticket.urgency === undefined ? undefined : `urgency:${ticket.urgency}`,
    ticket.impact === undefined ? undefined : `impact:${ticket.impact}`,
    ticket.type === undefined ? undefined : `type:${ticket.type}`,
    ticket.itilcategories_id === undefined ? undefined : `category:${ticket.itilcategories_id}`,
    ticket.entities_id === undefined ? undefined : `entity:${ticket.entities_id}`,
  ]) {
    if (value) labels.add(String(value));
  }
  return [...labels];
}

function subjectUrl(config: Config, ticket: GlpiTicket): string {
  return `${config.baseUrl.replace(/\/(?:apirest\.php|api)$/i, "")}/front/ticket.form.php?id=${ticket.id}`;
}

function subjectFromTicket(config: Config, ticket: GlpiTicket): Subject {
  const created = toIso(ticket.date_creation) ?? toIso(ticket.date) ?? toIso(ticket.date_mod) ?? new Date().toISOString();
  const updated = toIso(ticket.date_mod) ?? toIso(ticket.date_creation) ?? created;
  return {
    id: ticketId(ticket.id),
    kind: SUBJECT_KIND,
    title: ticket.name ?? String(ticket.id),
    description: ticket.content,
    status: statusFromTicket(config, ticket),
    created_at: created,
    updated_at: updated,
    labels: labelsFromTicket(ticket),
    assignee: assigneeFromTicket(ticket),
    url: subjectUrl(config, ticket),
    native_status: statusName(ticket.status),
    priority: priorityFromTicket(config, ticket),
    custom: {
      glpi_id: ticket.id,
      status: ticket.status,
      urgency: ticket.urgency,
      impact: ticket.impact,
      priority: ticket.priority,
      type: ticket.type,
      solvedate: ticket.solvedate,
      closedate: ticket.closedate,
      time_to_resolve: ticket.time_to_resolve,
      users_id_recipient: ticket.users_id_recipient,
      users_id_lastupdater: ticket.users_id_lastupdater,
      users_id_assign: ticket.users_id_assign,
      groups_id_assign: ticket.groups_id_assign,
      itilcategories_id: ticket.itilcategories_id,
      entities_id: ticket.entities_id,
      requesttypes_id: ticket.requesttypes_id,
      is_deleted: ticket.is_deleted,
      links: ticket.links,
    },
  };
}

function matchesFilters(config: Config, ticket: GlpiTicket, params: SubjectListParams): boolean {
  const subject = subjectFromTicket(config, ticket);
  if (config.query) {
    const needle = config.query.toLowerCase();
    const haystack = `${subject.title} ${subject.description ?? ""} ${(subject.labels ?? []).join(" ")}`.toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

function rangeFor(params: SubjectListParams): string {
  const limit = Math.max(1, Math.min(params.limit ?? 100, 100));
  const page = params.cursor && /^\d+$/.test(params.cursor) ? Number(params.cursor) : 1;
  const start = (page - 1) * limit;
  return `${start}-${start + limit - 1}`;
}

function listParams(params: SubjectListParams): Record<string, string | undefined> {
  return {
    range: rangeFor(params),
    expand_dropdowns: "true",
    get_hateoas: "false",
    sort: "date_mod",
    order: "DESC",
  };
}

function compact(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));
}

function createInput(config: Config, params: SubjectCreateRequest): Record<string, unknown> {
  const custom = params.custom ?? {};
  return compact({
    name: params.title,
    content: params.description,
    status: idValue(custom.status) ?? nativeStatusFor(config, params.status),
    priority: idValue(custom.priority) ?? nativePriorityFor(config, params.priority),
    urgency: idValue(custom.urgency),
    impact: idValue(custom.impact),
    type: idValue(custom.type),
    users_id_assign: idValue(params.assignee) ?? idValue(custom.users_id_assign),
    groups_id_assign: idValue(custom.groups_id_assign),
    users_id_recipient: idValue(custom.users_id_recipient),
    entities_id: idValue(custom.entities_id) ?? config.entityId,
    itilcategories_id: idValue(custom.itilcategories_id) ?? config.categoryId,
    requesttypes_id: idValue(custom.requesttypes_id),
    time_to_resolve: typeof custom.time_to_resolve === "string" ? custom.time_to_resolve : undefined,
  });
}

function updateInput(config: Config, id: string, patch: SubjectPatch): Record<string, unknown> {
  const custom = patch.custom ?? {};
  return compact({
    id: Number(id),
    name: typeof custom.name === "string" ? custom.name : typeof custom.subject === "string" ? custom.subject : undefined,
    content: typeof custom.content === "string" ? custom.content : typeof custom.description === "string" ? custom.description : undefined,
    status: idValue(custom.status) ?? nativeStatusFor(config, patch.status),
    priority: idValue(custom.priority) ?? nativePriorityFor(config, typeof custom.priority === "number" ? custom.priority : undefined),
    urgency: idValue(custom.urgency),
    impact: idValue(custom.impact),
    type: idValue(custom.type),
    users_id_assign: patch.assignee === undefined ? nullableIdValue(custom.users_id_assign) : nullableIdValue(patch.assignee),
    groups_id_assign: nullableIdValue(custom.groups_id_assign),
    itilcategories_id: nullableIdValue(custom.itilcategories_id),
    requesttypes_id: nullableIdValue(custom.requesttypes_id),
    time_to_resolve: typeof custom.time_to_resolve === "string" || custom.time_to_resolve === null ? custom.time_to_resolve : undefined,
  });
}

function followupInput(id: string, comment: string, custom: Record<string, unknown> = {}): Record<string, unknown> {
  return compact({
    itemtype: "Ticket",
    items_id: Number(id),
    content: comment,
    is_private: typeof custom.is_private === "boolean" ? (custom.is_private ? 1 : 0) : 0,
    requesttypes_id: idValue(custom.followup_requesttypes_id),
  });
}

class GlpiClient {
  private sessionToken: string | null = null;

  constructor(private readonly config: Config) {}

  private headers(init?: HeadersInit): Headers {
    const headers = new Headers(init);
    headers.set("Accept", "application/json");
    headers.set("Content-Type", "application/json");
    if (this.config.appToken) headers.set("App-Token", this.config.appToken);
    if (this.sessionToken) headers.set("Session-Token", this.sessionToken);
    return headers;
  }

  async initSession(): Promise<string> {
    if (this.sessionToken) return this.sessionToken;
    const headers = this.headers();
    headers.set("Authorization", `user_token ${this.config.userToken}`);
    const response = await fetch(`${this.config.baseUrl}/initSession`, { headers });
    const text = await response.text();
    if (!response.ok) throw new Error(`GLPI API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    const session = JSON.parse(text) as Session;
    this.sessionToken = session.session_token;
    return this.sessionToken;
  }

  async request<T>(path: string, init: RequestInit = {}, params: Record<string, string | undefined> = {}): Promise<T> {
    await this.initSession();
    const url = new URL(`${this.config.baseUrl}${path}`);
    for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, value);
    const response = await fetch(url, { ...init, headers: this.headers(init.headers) });
    const text = await response.text();
    if (!response.ok) throw new Error(`GLPI API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
  }

  async list(params: SubjectListParams): Promise<ListResponse> {
    return this.request<ListResponse>("/Ticket", {}, listParams(params));
  }

  async get(id: string): Promise<GlpiTicket> {
    return this.request<GlpiTicket>(`/Ticket/${encodeURIComponent(id)}`, {}, { expand_dropdowns: "true", get_hateoas: "false" });
  }

  async create(params: SubjectCreateRequest): Promise<GlpiTicket> {
    const result = await this.request<{ id?: number } | GlpiTicket>("/Ticket", {
      method: "POST",
      body: JSON.stringify({ input: createInput(this.config, params) }),
    });
    const id = "id" in result && result.id !== undefined ? result.id : (result as GlpiTicket).id;
    return this.get(String(id));
  }

  async update(id: string, patch: SubjectPatch): Promise<GlpiTicket> {
    await this.request(`/Ticket/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ input: updateInput(this.config, id, patch) }),
    });
    if (patch.comment) {
      await this.request("/ITILFollowup", {
        method: "POST",
        body: JSON.stringify({ input: followupInput(id, patch.comment, patch.custom ?? {}) }),
      });
    }
    return this.get(id);
  }
}

function nextCursor(params: SubjectListParams, result: ListResponse): string | null {
  const limit = Math.max(1, Math.min(params.limit ?? 100, 100));
  const page = params.cursor && /^\d+$/.test(params.cursor) ? Number(params.cursor) : 1;
  return result.length >= limit ? String(page + 1) : null;
}

function buildBackend(): SubjectBackend {
  let cached: { client: GlpiClient; config: Config } | null = null;
  const runtime = (): { client: GlpiClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new GlpiClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const result = await client.list(params);
      const tickets = result.filter((ticket) => matchesFilters(config, ticket, params));
      return {
        subjects: tickets.map((ticket) => subjectFromTicket(config, ticket)),
        next_cursor: nextCursor(params, result),
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      return subjectFromTicket(config, await client.get(parseTicketId(params.id)));
    },
    async create(params) {
      const { client, config } = runtime();
      return subjectFromTicket(config, await client.create(params));
    },
    async update(params) {
      const { client, config } = runtime();
      return subjectFromTicket(config, await client.update(parseTicketId(params.id), params.patch));
    },
    async status(params) {
      const { client, config } = runtime();
      return subjectFromTicket(config, await client.update(parseTicketId(params.id), { status: params.status }));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: true,
        supports_pagination: true,
        native_status_values: ["New", "Processing assigned", "Pending", "Solved", "Closed"],
        status_dispatch_hints: [
          { native_status: "New", status: "ready" },
          { native_status: "Processing assigned", status: "in-progress" },
          { native_status: "Pending", status: "blocked" },
          { native_status: "Solved", status: "done" },
          { native_status: "Closed", status: "cancelled" },
        ],
        custom_fields: ["glpi_id", "status", "urgency", "impact", "priority", "type", "solvedate", "closedate", "time_to_resolve", "users_id_recipient", "users_id_lastupdater", "users_id_assign", "groups_id_assign", "itilcategories_id", "entities_id", "requesttypes_id", "is_deleted", "links"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list({ limit: 1 });
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export { GlpiClient, assigneeFromTicket, createInput, followupInput, labelsFromTicket, listParams, matchesFilters, nativePriorityFor, nativeStatusFor, nextCursor, normalizeBaseUrl, parseTicketId, priorityFromTicket, rangeFor, statusFromTicket, subjectFromTicket, toIso, updateInput };

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "GLPI tickets subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "GLPI_BASE_URL", description: "GLPI REST API base URL, for example https://glpi.example.com/apirest.php.", required: true },
    { name: "GLPI_USER_TOKEN", description: "GLPI user token used to initialize an API session.", required: true, sensitive: true },
    { name: "GLPI_APP_TOKEN", description: "Optional GLPI app token.", required: false, sensitive: true },
    { name: "GLPI_QUERY", description: "Optional GLPI ticket text query applied locally to list calls.", required: false },
    { name: "GLPI_ENTITY_ID", description: "Optional default GLPI entity id used for create calls.", required: false },
    { name: "GLPI_CATEGORY_ID", description: "Optional default GLPI ITIL category id used for create calls.", required: false },
    { name: "GLPI_READY_STATUS_ID", description: "Native GLPI status id for Animus ready.", required: false },
    { name: "GLPI_IN_PROGRESS_STATUS_ID", description: "Native GLPI status id for Animus in-progress.", required: false },
    { name: "GLPI_BLOCKED_STATUS_ID", description: "Native GLPI status id for Animus blocked.", required: false },
    { name: "GLPI_DONE_STATUS_ID", description: "Native GLPI status id for Animus done.", required: false },
    { name: "GLPI_CANCELLED_STATUS_ID", description: "Native GLPI status id for Animus cancelled.", required: false },
    { name: "GLPI_HIGH_PRIORITY_ID", description: "Native GLPI priority id for high Animus priority.", required: false },
    { name: "GLPI_MEDIUM_PRIORITY_ID", description: "Native GLPI priority id for medium Animus priority.", required: false },
    { name: "GLPI_LOW_PRIORITY_ID", description: "Native GLPI priority id for low Animus priority.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
