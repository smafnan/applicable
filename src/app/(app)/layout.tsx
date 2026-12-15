import { AppShell } from "@/components/shell/AppShell";

/** The pages that share the app's rail and navigation. The tracker has a frame of its own. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
