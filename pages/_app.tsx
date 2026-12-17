import type { AppProps } from "next/app";
import Head from "next/head";
import { useEffect } from "react";
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google";
import { LazyMotion, MotionConfig } from "framer-motion";
import { AppShell } from "@/components/AppShell";
import { Onboarding } from "@/components/Onboarding";
import { AppointmentReminderKeeper } from "@/components/AppointmentReminderKeeper";
import { VaccineReminderKeeper } from "@/components/VaccineReminderKeeper";
import { MeterReminderKeeper } from "@/components/MeterReminderKeeper";
import { PharmacyReminderKeeper } from "@/components/PharmacyReminderKeeper";
import { ExpenseReminderKeeper } from "@/components/ExpenseReminderKeeper";
import { LoanReminderKeeper } from "@/components/LoanReminderKeeper";
import { LoanSharingKeeper } from "@/components/LoanSharingKeeper";
import { MedicationReminderKeeper } from "@/components/MedicationReminderKeeper";
import { ParcelReminderKeeper } from "@/components/ParcelReminderKeeper";
import { PlantReminderKeeper } from "@/components/PlantReminderKeeper";
import { ReminderKeeper } from "@/components/ReminderKeeper";
import { ScanQueueRunner } from "@/components/ScanQueueRunner";
import { ShareReceiver } from "@/components/ShareReceiver";
import { ToastProvider } from "@/components/Toast";
import { UpdateGate } from "@/components/UpdateGate";
import { VehicleReminderKeeper } from "@/components/VehicleReminderKeeper";
import { WeeklySummaryKeeper } from "@/components/WeeklySummaryKeeper";
import { HomeReminderKeeper } from "@/components/HomeReminderKeeper";
import { useKeyboardReveal } from "@/hooks/useKeyboardReveal";
import { useNativeBootstrap } from "@/hooks/useNativeBootstrap";
import { AccountProvider } from "@/lib/account/AccountProvider";
import { SettingsProvider } from "@/lib/settings/SettingsProvider";
import { trackScreens } from "@/services/lastScreen";
import { startOffline } from "@/services/offline";
import "@/styles/globals.scss";
import "@/styles/planColors.scss";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const instrumentSerif = Instrument_Serif({
  variable: "--font-instrument-serif",
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
});

// Loaded once React has painted: keeps the animation engine out of the first page JS.
const loadMotionFeatures = () => import("@/lib/motionFeatures").then((mod) => mod.default);

function Bootstrap() {
  useNativeBootstrap();
  useKeyboardReveal();
  // The site opens offline on the pages already seen (never in the Android app).
  useEffect(() => {
    void startOffline();
  }, []);
  // Remembered for the feedback form: which screen the person came from.
  useEffect(() => trackScreens(), []);
  return null;
}

export default function App({ Component, pageProps }: AppProps) {
  return (
    <>
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      </Head>
      {/* Font families exposed on :root so fixed and portaled UI get them too. */}
      <style jsx global>{`
        :root {
          --font-geist-sans: ${geistSans.style.fontFamily};
          --font-geist-mono: ${geistMono.style.fontFamily};
          --font-instrument-serif: ${instrumentSerif.style.fontFamily};
        }
      `}</style>
      <MotionConfig reducedMotion="user">
        {/* Above every provider: an `m.` outside LazyMotion never animates (stays at `initial`).
            Features arrive after the first paint; strict flags any stray `motion.`. */}
        <LazyMotion features={loadMotionFeatures} strict>
          <SettingsProvider>
            <ToastProvider>
              <AccountProvider>
                <Bootstrap />
                <AppShell>
                  <Component {...pageProps} />
                </AppShell>
                <Onboarding />
                <ReminderKeeper />
                <ParcelReminderKeeper />
                <VehicleReminderKeeper />
                <HomeReminderKeeper />
                <ExpenseReminderKeeper />
                <WeeklySummaryKeeper />
                <LoanReminderKeeper />
                <PlantReminderKeeper />
                <MedicationReminderKeeper />
                <AppointmentReminderKeeper />
                <VaccineReminderKeeper />
                <MeterReminderKeeper />
                <PharmacyReminderKeeper />
                <LoanSharingKeeper />
                <ScanQueueRunner />
                <ShareReceiver />
                <UpdateGate />
              </AccountProvider>
            </ToastProvider>
          </SettingsProvider>
        </LazyMotion>
      </MotionConfig>
    </>
  );
}
