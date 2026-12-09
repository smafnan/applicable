"use client";

import { createContext, useContext, type CSSProperties, type ElementType, type ReactNode } from "react";

/**
 * Page-break pushes: extra top space, in px, for the blocks that would
 * otherwise straddle a page boundary. Computed by PagedDocument.
 */
export const PushContext = createContext<Record<string, number>>({});

interface UnitProps {
  id: string;
  as?: ElementType;
  /** Keep this block on the same page as the one after it (headings). */
  keep?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

/** An unbreakable block of the document. */
export function Unit({ id, as: Tag = "div", keep, className, style, children }: UnitProps) {
  const push = useContext(PushContext)[id];
  return (
    <Tag data-cv-unit={id} data-cv-keep={keep ? "" : undefined} className={className} style={push ? { ...style, marginTop: push } : style}>
      {children}
    </Tag>
  );
}
