import { describe, it, expect } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import {
  leads,
  conversations,
  leadStatusEnum,
  leadOutcomeEnum,
  leadChannelEnum,
  notificationDeliveries,
  clients,
  tasks,
  taskStatusEnum,
  taskRemindModeEnum,
  settings,
  taskDigestSubscriptions,
  leadEvents,
} from "./schema.js";

describe("lead enums", () => {
  it("lead_status carries the pipeline stages", () => {
    expect(leadStatusEnum.enumValues).toEqual([
      "new",
      "contacted",
      "qualified",
      "proposal",
      "won",
      "lost",
    ]);
  });

  it("lead_outcome carries the close outcomes", () => {
    expect(leadOutcomeEnum.enumValues).toEqual([
      "pending",
      "won",
      "lost",
      "disqualified",
    ]);
  });

  it("lead_channel carries the intake channels", () => {
    expect(leadChannelEnum.enumValues).toEqual([
      "whatsapp",
      "phone",
      "email",
      "referral",
      "web",
      "other",
    ]);
  });
});

describe("leads table", () => {
  const config = getTableConfig(leads);
  const col = (name: string) => config.columns.find((c) => c.name === name);

  it("is named leads with a text primary key id", () => {
    expect(config.name).toBe("leads");
    const id = col("id");
    expect(id?.primary).toBe(true);
    expect(id?.hasDefault).toBe(true); // cuid2 $defaultFn
  });

  it("requires name and makes contact fields nullable", () => {
    expect(col("name")?.notNull).toBe(true);
    expect(col("company")?.notNull).toBe(false);
    expect(col("phone")?.notNull).toBe(false);
    expect(col("email")?.notNull).toBe(false);
  });

  it("status defaults to new and is not null", () => {
    const status = col("status");
    expect(status?.notNull).toBe(true);
    expect(status?.default).toBe("new");
  });

  it("channel defaults to whatsapp; outcome is nullable", () => {
    expect(col("channel")?.default).toBe("whatsapp");
    expect(col("channel")?.notNull).toBe(true);
    expect(col("outcome")?.notNull).toBe(false);
  });

  it("estimated_value and owner_id and next_follow_up_at are nullable", () => {
    expect(col("estimated_value")?.notNull).toBe(false);
    expect(col("owner_id")?.notNull).toBe(false);
    expect(col("next_follow_up_at")?.notNull).toBe(false);
  });

  it("indexes status and next_follow_up_at", () => {
    const indexedColumns = config.indexes.flatMap((idx) =>
      idx.config.columns.map((c) => ("name" in c ? c.name : ""))
    );
    expect(indexedColumns).toContain("status");
    expect(indexedColumns).toContain("next_follow_up_at");
  });
});

describe("conversations table", () => {
  const config = getTableConfig(conversations);
  const col = (name: string) => config.columns.find((c) => c.name === name);

  it("is named conversations with a text primary key id", () => {
    expect(config.name).toBe("conversations");
    expect(col("id")?.primary).toBe(true);
    expect(col("id")?.hasDefault).toBe(true);
  });

  it("requires body and occurred_at", () => {
    expect(col("body")?.notNull).toBe(true);
    expect(col("occurred_at")?.notNull).toBe(true);
  });

  it("lead_id is a FK to leads.id with ON DELETE CASCADE", () => {
    expect(config.foreignKeys).toHaveLength(1);
    const ref = config.foreignKeys[0]!.reference();
    expect(ref.columns[0]!.name).toBe("lead_id");
    expect(ref.foreignColumns[0]!.name).toBe("id");
    expect(ref.foreignColumns[0]!.table).toBe(leads);
    expect(config.foreignKeys[0]!.onDelete).toBe("cascade");
  });

  it("has a composite index on (lead_id, occurred_at)", () => {
    const composite = config.indexes.find(
      (idx) => idx.config.columns.length === 2
    );
    const names = composite?.config.columns.map((c) =>
      "name" in c ? c.name : ""
    );
    expect(names).toEqual(["lead_id", "occurred_at"]);
  });
});

describe("clients table", () => {
  const config = getTableConfig(clients);
  const col = (name: string) => config.columns.find((c) => c.name === name);

  it("is named clients with a text primary key phone", () => {
    expect(config.name).toBe("clients");
    const phone = col("phone");
    expect(phone?.primary).toBe(true);
    expect(phone?.notNull).toBe(true);
    expect(phone?.hasDefault).toBe(false); // caller supplies the normalized phone
  });

  it("makes name and email nullable (collected over time)", () => {
    expect(col("name")?.notNull).toBe(false);
    expect(col("email")?.notNull).toBe(false);
  });

  it("requires created_at and updated_at with defaults", () => {
    expect(col("created_at")?.notNull).toBe(true);
    expect(col("created_at")?.hasDefault).toBe(true); // defaultNow()
    expect(col("updated_at")?.notNull).toBe(true);
    expect(col("updated_at")?.hasDefault).toBe(true); // defaultNow()
  });
});

describe("notification_deliveries table", () => {
  const config = getTableConfig(notificationDeliveries);
  const col = (name: string) => config.columns.find((c) => c.name === name);

  it("is named notification_deliveries", () => {
    expect(config.name).toBe("notification_deliveries");
  });

  it("requires recipient_phone, dedupe_key and sent_at", () => {
    expect(col("recipient_phone")?.notNull).toBe(true);
    expect(col("dedupe_key")?.notNull).toBe(true);
    expect(col("sent_at")?.notNull).toBe(true);
    expect(col("sent_at")?.hasDefault).toBe(true); // defaultNow()
  });

  it("has a composite primary key on (recipient_phone, dedupe_key)", () => {
    expect(config.primaryKeys).toHaveLength(1);
    const pkColumns = config.primaryKeys[0]!.columns.map((c) => c.name);
    expect(pkColumns).toEqual(["recipient_phone", "dedupe_key"]);
    // No standalone column-level primary key.
    expect(col("recipient_phone")?.primary).toBe(false);
  });
});

describe("task enums", () => {
  it("task_status is the explicit three-state enum (no soft-delete boolean)", () => {
    expect(taskStatusEnum.enumValues).toEqual(["open", "done", "archived"]);
  });

  it("task_remind_mode carries daily vs on_date", () => {
    expect(taskRemindModeEnum.enumValues).toEqual(["daily", "on_date"]);
  });
});

describe("tasks table", () => {
  const config = getTableConfig(tasks);
  const col = (name: string) => config.columns.find((c) => c.name === name);

  it("is named tasks with a text primary key id (cuid2, matches leads)", () => {
    expect(config.name).toBe("tasks");
    const id = col("id");
    expect(id?.primary).toBe(true);
    expect(id?.hasDefault).toBe(true); // cuid2 $defaultFn, matches leads.id
  });

  it("body is required free text", () => {
    expect(col("body")?.notNull).toBe(true);
  });

  it("status is the explicit enum, not null, defaults to open", () => {
    const status = col("status");
    expect(status?.notNull).toBe(true);
    expect(status?.default).toBe("open");
  });

  it("created_at and updated_at are not null with defaults (matches leads)", () => {
    expect(col("created_at")?.notNull).toBe(true);
    expect(col("created_at")?.hasDefault).toBe(true);
    expect(col("updated_at")?.notNull).toBe(true);
    expect(col("updated_at")?.hasDefault).toBe(true);
  });

  it("done_at and archived_at are nullable: archived is the soft delete", () => {
    expect(col("done_at")?.notNull).toBe(false);
    expect(col("archived_at")?.notNull).toBe(false);
    expect(col("deleted_at")).toBeUndefined();
    expect(col("is_deleted")).toBeUndefined();
  });

  it("created_by_phone records the creating phone and is required", () => {
    expect(col("created_by_phone")?.notNull).toBe(true);
  });

  it("remind_mode is required and defaults to daily; remind_on is a nullable date", () => {
    const remindMode = col("remind_mode");
    expect(remindMode?.notNull).toBe(true);
    expect(remindMode?.default).toBe("daily");
    const remindOn = col("remind_on");
    expect(remindOn?.notNull).toBe(false);
    expect(remindOn?.columnType).toBe("PgDateString");
  });

  it("indexes status, the digest's primary filter column", () => {
    const indexedColumns = config.indexes.flatMap((idx) =>
      idx.config.columns.map((c) => ("name" in c ? c.name : ""))
    );
    expect(indexedColumns).toContain("status");
  });
});

describe("settings table (one row: the on/off switches)", () => {
  const config = getTableConfig(settings);

  it("is named settings with a fixed singleton text id", () => {
    expect(config.name).toBe("settings");
    const id = config.columns.find((c) => c.name === "id");
    expect(id?.primary).toBe(true);
    expect(id?.default).toBe("global");
  });

  it("keeps no digest columns: each subscription has its own", () => {
    expect(config.columns.map((c) => c.name)).toEqual([
      "id",
      "ai_conversation_enabled",
      "meta_leads_auto_reply_enabled",
      "created_at",
      "updated_at",
    ]);
  });
});

describe("task_digest_subscriptions table", () => {
  it("timezone is required and has no built-in default (the business's applies)", () => {
    const tz = getTableConfig(taskDigestSubscriptions).columns.find(
      (c) => c.name === "digest_timezone"
    );
    expect(tz?.notNull).toBe(true);
    expect(tz?.default).toBeUndefined();
  });
});

describe("lead_events table (audit: who changed which lead field)", () => {
  const config = getTableConfig(leadEvents);
  const col = (name: string) => config.columns.find((c) => c.name === name);

  it("lead_events has lead_id, actor, kind, changes, at", () => {
    expect(config.name).toBe("lead_events");
    for (const name of ["id", "lead_id", "at", "actor", "kind", "changes"]) {
      expect(col(name), name).toBeDefined();
    }
    for (const name of ["lead_id", "at", "actor", "kind", "changes"]) {
      expect(col(name)?.notNull, name).toBe(true);
    }
    expect(col("changes")?.columnType).toBe("PgJsonb");
  });

  it("lead_id references leads.id", () => {
    expect(config.foreignKeys).toHaveLength(1);
    const ref = config.foreignKeys[0]!.reference();
    expect(ref.foreignTable).toBe(leads);
  });

  it("deleting a lead is refused while it has audit rows (no cascade)", () => {
    const fk = config.foreignKeys[0]!;
    expect(fk.onDelete ?? "no action").toBe("no action");
  });
});
