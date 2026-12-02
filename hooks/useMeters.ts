import { useEffect, useState } from "react";
import { meterStore, type MeterRecord } from "@/services/meterStore";

/** "Mes compteurs": every meter and reading, kept up to date. */
export function useMeters() {
  const [records, setRecords] = useState<MeterRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      void meterStore.list().then((all) => {
        if (cancelled) return;
        setRecords(all);
        setIsLoading(false);
      });
    load();
    const unsubscribe = meterStore.subscribe(load);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  return { records, isLoading };
}
