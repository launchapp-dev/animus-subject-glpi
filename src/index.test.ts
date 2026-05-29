import { describe, expect, it } from "vitest";
import { assigneeFromTicket, createInput, followupInput, labelsFromTicket, listParams, matchesFilters, nativePriorityFor, nativeStatusFor, nextCursor, normalizeBaseUrl, parseTicketId, priorityFromTicket, rangeFor, statusFromTicket, subjectFromTicket, toIso, updateInput } from "./index.js";

const config = {
  baseUrl: "https://glpi.example.test/apirest.php",
  userToken: "token",
  appToken: "app",
  query: "strict install",
  entityId: 1,
  categoryId: 12,
  statusMap: {
    ready: 1,
    "in-progress": 2,
    blocked: 4,
    done: 5,
    cancelled: 6,
  },
  priorityMap: {
    high: 5,
    medium: 3,
    low: 2,
  },
};

const ticket = {
  id: 42,
  name: "Strict install fails",
  content: "Signature verification fails.",
  status: 2,
  urgency: 4,
  impact: 4,
  priority: 5,
  type: 1,
  date_creation: "2026-01-01 00:00:00",
  date_mod: "2026-01-02 00:00:00",
  users_id_assign: 7,
  groups_id_assign: 3,
  users_id_recipient: 5,
  itilcategories_id: 12,
  entities_id: 1,
  requesttypes_id: 2,
  is_deleted: 0,
};

describe("GLPI ticket subject mapping", () => {
  it("normalizes base URLs and parses ids", () => {
    expect(normalizeBaseUrl("https://glpi.example/apirest.php")).toBe("https://glpi.example/apirest.php");
    expect(normalizeBaseUrl("https://glpi.example/api")).toBe("https://glpi.example/api");
    expect(normalizeBaseUrl("https://glpi.example/")).toBe("https://glpi.example/apirest.php");
    expect(parseTicketId("glpi.ticket:42")).toBe("42");
    expect(parseTicketId("42")).toBe("42");
    expect(() => parseTicketId("glpi.ticket:bad/id")).toThrow(/expected id/);
  });

  it("maps status, labels, assignee, and priority", () => {
    expect(statusFromTicket(config, ticket)).toBe("in-progress");
    expect(statusFromTicket(config, { ...ticket, status: 1, users_id_assign: undefined })).toBe("ready");
    expect(statusFromTicket(config, { ...ticket, status: 4 })).toBe("blocked");
    expect(statusFromTicket(config, { ...ticket, status: 5 })).toBe("done");
    expect(statusFromTicket(config, { ...ticket, status: 6 })).toBe("cancelled");
    expect(nativeStatusFor(config, "done")).toBe(5);
    expect(labelsFromTicket(ticket)).toEqual(["Processing assigned", "priority:5", "urgency:4", "impact:4", "type:1", "category:12", "entity:1"]);
    expect(assigneeFromTicket(ticket)).toBe("7");
    expect(priorityFromTicket(config, ticket)).toBe(1);
    expect(nativePriorityFor(config, 5)).toBe(2);
  });

  it("builds list/create/update/followup payloads", () => {
    expect(rangeFor({ limit: 25, cursor: "3" })).toBe("50-74");
    expect(listParams({ limit: 25, cursor: "3" })).toEqual({
      range: "50-74",
      expand_dropdowns: "true",
      get_hateoas: "false",
      sort: "date_mod",
      order: "DESC",
    });
    expect(createInput(config, { kind: "glpi.ticket", title: "New ticket", description: "Details", status: "blocked", assignee: "7", priority: 3, custom: { urgency: 4 } })).toEqual({
      name: "New ticket",
      content: "Details",
      status: 4,
      priority: 3,
      urgency: 4,
      users_id_assign: 7,
      entities_id: 1,
      itilcategories_id: 12,
    });
    expect(updateInput(config, "42", { status: "done", assignee: null, custom: { subject: "Resolved", description: "Fixed", priority: 5, itilcategories_id: null } })).toEqual({
      id: 42,
      name: "Resolved",
      content: "Fixed",
      status: 5,
      priority: 5,
      users_id_assign: null,
      itilcategories_id: null,
    });
    expect(followupInput("42", "Fixed", { is_private: true })).toEqual({
      itemtype: "Ticket",
      items_id: 42,
      content: "Fixed",
      is_private: 1,
    });
  });

  it("applies filters, dates, and pagination", () => {
    expect(toIso("2026-01-01T00:00:00Z")).toBe("2026-01-01T00:00:00.000Z");
    expect(matchesFilters(config, ticket, { labels_all: ["category:12"], assignee: ["7"] })).toBe(true);
    expect(matchesFilters(config, ticket, { labels_all: ["support"] })).toBe(false);
    expect(matchesFilters(config, ticket, { status: ["ready"] })).toBe(false);
    expect(matchesFilters(config, ticket, { updated_since: "2026-02-01T00:00:00.000Z" })).toBe(false);
    expect(nextCursor({ limit: 2, cursor: "4" }, [ticket, { ...ticket, id: 43 }])).toBe("5");
    expect(nextCursor({ limit: 2 }, [ticket])).toBeNull();
  });

  it("emits required Animus subject fields", () => {
    expect(subjectFromTicket(config, ticket)).toMatchObject({
      id: "glpi.ticket:42",
      kind: "glpi.ticket",
      title: "Strict install fails",
      description: "Signature verification fails.",
      assignee: "7",
      native_status: "Processing assigned",
      status: "in-progress",
      priority: 1,
      labels: ["Processing assigned", "priority:5", "urgency:4", "impact:4", "type:1", "category:12", "entity:1"],
      url: "https://glpi.example.test/front/ticket.form.php?id=42",
    });
  });
});
