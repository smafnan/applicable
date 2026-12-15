import type { Metadata } from "next";
import { Suspense } from "react";
import { Workspace, WorkspaceSkeleton } from "@/components/workspace/Workspace";

export const metadata: Metadata = { title: "Application" };

export default function ApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense fallback={<WorkspaceSkeleton />}>{params.then(({ id }) => <Workspace id={id} />)}</Suspense>;
}
