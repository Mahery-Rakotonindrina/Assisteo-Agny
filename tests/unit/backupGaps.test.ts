import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { newerMigrations, schemaGaps } from "@/scripts/lib/backup.mjs";

const known = new Set(["0001_init.sql", "0002_parcels.sql"]);
const backup = (migrations: string[], tables: Record<string, unknown[]> = {}) => ({
  tables: { _migrations: migrations.map((name) => ({ name })), analyses: [], "auth.users": [], ...tables },
});

describe("a backup newer than master's code", () => {
  it("has no gap when the backup and the code have the same migrations", () => {
    expect(schemaGaps(backup([...known]), known)).toEqual({ problems: [], waiting: [] });
  });

  it("fails without develop's migrations, as before", () => {
    const gaps = schemaGaps(backup([...known, "0003_tanks.sql"], { rain_tanks: [{ id: "m1" }] }), known);
    expect(gaps.waiting).toEqual([]);
    expect(gaps.problems).toEqual(["_migrations: 1 migration(s) of the backup are not in this code", "rain_tanks: in the backup, but this code can't restore it (scripts/lib/backup.mjs)"]);
  });

  it("only waits for master when develop has the migration and creates the table", () => {
    const newer = { migrations: new Set(["0003_tanks.sql"]), tables: new Set(["rain_tanks"]) };
    const gaps = schemaGaps(backup([...known, "0003_tanks.sql"], { rain_tanks: [{ id: "m1" }] }), known, newer);
    expect(gaps.problems).toEqual([]);
    expect(gaps.waiting).toEqual(["_migrations: 0003_tanks.sql", "rain_tanks: saved, restored by develop's code"]);
  });

  it("still fails on a migration or a table develop doesn't know either", () => {
    const newer = { migrations: new Set(["0003_tanks.sql"]), tables: new Set(["rain_tanks"]) };
    const gaps = schemaGaps(backup([...known, "0003_tanks.sql", "0004_by_hand.sql"], { rain_tanks: [], made_by_hand: [] }), known, newer);
    expect(gaps.problems).toEqual(["_migrations: 1 migration(s) of the backup are not in this code", "made_by_hand: in the backup, but this code can't restore it (scripts/lib/backup.mjs)"]);
    expect(gaps.waiting).toEqual(["_migrations: 0003_tanks.sql", "rain_tanks: saved, restored by develop's code"]);
  });
});

describe("develop's migrations, read as text", () => {
  let dir = "";
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("lists the migrations master lacks and the public tables they create", () => {
    dir = mkdtempSync(join(tmpdir(), "migrations-"));
    writeFileSync(join(dir, "0001_init.sql"), "create table if not exists public.analyses (id text);");
    writeFileSync(join(dir, "0003_meters.sql"), "CREATE TABLE IF NOT EXISTS public.Utility_Meters (id text);\ncreate table public.meter_notes (id text);\ncreate table if not exists auth.other (id text);");
    writeFileSync(join(dir, "0004_limit.sql"), "alter table public.user_settings add constraint size check (true);");
    writeFileSync(join(dir, "README.md"), "create table public.not_a_migration (id text);");

    const newer = newerMigrations(dir, known);
    expect([...newer.migrations].sort()).toEqual(["0003_meters.sql", "0004_limit.sql"]);
    expect([...newer.tables].sort()).toEqual(["meter_notes", "utility_meters"]);
  });
});
