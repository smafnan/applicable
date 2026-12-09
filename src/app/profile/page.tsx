import type { Metadata } from "next";
import { ProfilePage } from "@/components/profile/ProfilePage";

export const metadata: Metadata = { title: "My profile" };

export default function Page() {
  return <ProfilePage />;
}
