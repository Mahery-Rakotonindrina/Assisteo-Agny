import { useMemo } from "react";
import { monthExpenses } from "@/lib/expenses";
import { loanRemaining, repaidAt } from "@/lib/loans";
import { paperKind } from "@/lib/papers";
import { useSettings } from "@/lib/settings/SettingsProvider";
import { yearReview, type YearReview } from "@/lib/yearReview";
import { useExpenses } from "./useExpenses";
import { useBudgetSources, useExpenseSources } from "./useExpenseSources";
import { useHistory } from "./useHistory";
import { useLoans } from "./useLoans";
import { useParcels } from "./useParcels";
import { usePlan } from "./usePlan";
import { usePlants } from "./usePlants";

/**
 * The review of `year` from what is on this device (spending only with "Mes
 * dépenses", loans only with "Prêts"). Reads a lot of stores: mount it only
 * where it is needed. `review` is null until the stores have answered.
 */
export function useYearReview(year: number, now: number): YearReview | null {
  const { has } = usePlan();
  const withExpenses = has("expenses");
  const withLoans = has("loans");
  const { settings, ready } = useSettings();
  const { records, isLoading: expensesLoading } = useExpenses();
  const sources = useBudgetSources(records, useExpenseSources());
  const { parcels, isLoading: parcelsLoading } = useParcels();
  const { entries, isLoading: historyLoading } = useHistory();
  const { loans, isLoading: loansLoading } = useLoans();
  const { plants, isLoading: plantsLoading } = usePlants();
  const loading = !ready || historyLoading || parcelsLoading || plantsLoading || (withExpenses && expensesLoading) || (withLoans && loansLoading);

  const appointments = settings.appointments;
  const vaccines = settings.vaccines;
  return useMemo(() => {
    if (loading) return null;
    const spending = withExpenses ? Array.from({ length: 12 }, (_, month) => `${year}-${String(month + 1).padStart(2, "0")}`).flatMap((key) => monthExpenses(records, sources, key)) : null;
    return yearReview({
      year,
      now,
      scans: entries.map((entry) => ({ createdAt: entry.createdAt, category: entry.analysis.category, isPaper: paperKind(entry) !== null })),
      parcels,
      spending,
      loansRepaidAt: withLoans ? loans.map((loan) => (loanRemaining(loan) <= 0 ? repaidAt(loan) : null)) : null,
      appointments: appointments ?? [],
      vaccines: vaccines ?? [],
      plants,
    });
  }, [loading, year, now, withExpenses, withLoans, records, sources, entries, parcels, loans, appointments, vaccines, plants]);
}
