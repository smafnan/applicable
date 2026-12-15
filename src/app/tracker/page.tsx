import type { Metadata } from "next";
import { TrackerPage } from "@/components/tracker/TrackerPage";

export const metadata: Metadata = { title: "Tracker" };

export default function Page() {
  return <TrackerPage />;
}
