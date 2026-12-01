import { createRowSync } from "./rowSync";
import { METER_TABLE, meterStore, type MeterRecord } from "./meterStore";

// Syncs "Mes compteurs" with the account (table "utility_meters", migration
// 0027, see services/rowSync.ts). Fails quietly before the migration: the
// meters stay on the device meanwhile.

// Incremental: readings pile up month after month.
const meters = createRowSync<MeterRecord>(METER_TABLE, meterStore, { incremental: true });

export const syncMeters = meters.sync;

/** Keeps "Mes compteurs" synced while signed in. Returns the stop function. */
export const startMeterSync = meters.start;
