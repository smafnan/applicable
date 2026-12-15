import type { Metadata } from "next";
import { DesignsPage } from "@/components/design/DesignsPage";

export const metadata: Metadata = { title: "Designs" };

export default function Page() {
  return <DesignsPage />;
}
