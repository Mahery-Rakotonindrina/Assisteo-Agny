import { useTranslation } from "@/hooks/useTranslation";
import { formatMeasure } from "@/lib/format";
import { unitOf, type Utility } from "@/lib/meters";

/** The numbers of "Mes compteurs": an index or a use (a decimal under 10), a use per day (one decimal, two under 1), the unit ("kWh", "m³"). */
export function useMeterFormat() {
  const { t, locale } = useTranslation();
  return {
    amount: (value: number) => formatMeasure(value, Math.abs(value) < 10 ? 2 : Math.abs(value) < 1000 ? 1 : 0, locale),
    perDay: (value: number) => formatMeasure(value, value < 1 ? 2 : 1, locale),
    unit: (utility: Utility) => t(`meters.units.${unitOf[utility]}`),
  };
}
