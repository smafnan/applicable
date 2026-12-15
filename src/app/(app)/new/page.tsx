import type { Metadata } from "next";
import { NewApplication } from "@/components/wizard/NewApplication";

export const metadata: Metadata = { title: "New application" };

export default function NewApplicationPage() {
  return <NewApplication />;
}
