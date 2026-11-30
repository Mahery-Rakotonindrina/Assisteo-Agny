import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { readingsOf, scanMeterId, scanReadingId } from "@/lib/meters";
import { meterStore } from "@/services/meterStore";

// The same scan kept twice (a double tap, or on two devices that synced): one
// meter and one reading, written over, never a second of each.

beforeEach(async () => {
  await meterStore.wipe();
});

describe("meters: a scan kept twice", () => {
  it("draws the ids from the scan's, within the table's 64 characters", () => {
    expect(scanReadingId("abc")).toBe("reading-scan:abc");
    expect(scanMeterId("abc")).toBe("meter-scan:abc");
    expect(scanReadingId("x".repeat(80))).toHaveLength(64);
  });

  it("writes the same reading over, even when both saves run at once", async () => {
    const fields = { meterId: "m1", value: 12480, at: 1_000, scanId: "scan-1" };
    await Promise.all([meterStore.saveReading(fields, undefined, scanReadingId("scan-1")), meterStore.saveReading(fields, undefined, scanReadingId("scan-1"))]);
    await meterStore.saveReading({ ...fields, value: 12481 }, undefined, scanReadingId("scan-1"));
    const readings = readingsOf(await meterStore.list(), "m1");
    expect(readings.map((reading) => [reading.id, reading.value])).toEqual([["reading-scan:scan-1", 12481]]);
  });

  it("creates the meter of a scan once, and keeps its first creation date", async () => {
    const first = await meterStore.saveMeter({ utility: "electricity", name: "Maison", number: "0452" }, "Électricité", undefined, scanMeterId("scan-1"));
    const again = await meterStore.saveMeter({ utility: "electricity", name: "", number: "0452" }, "Électricité", undefined, scanMeterId("scan-1"));
    const meters = (await meterStore.list()).filter((record) => record.kind === "meter");
    expect(meters).toHaveLength(1);
    expect(again.id).toBe(first.id);
    expect(again.createdAt).toBe(first.createdAt);
  });

  it("still gives a typed reading a new id each time", async () => {
    await meterStore.saveReading({ meterId: "m1", value: 10, at: 1_000 });
    await meterStore.saveReading({ meterId: "m1", value: 20, at: 2_000 });
    expect(readingsOf(await meterStore.list(), "m1")).toHaveLength(2);
  });
});
