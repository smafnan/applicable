/**
 * Page breaks. The document flows as one tall block; any unbreakable unit
 * that would straddle a page boundary gets extra top space so it starts at
 * the top margin of the next page. With those pushes applied, page
 * boundaries fall on empty space, so the same markup can be shown as
 * separate pages on screen and printed with zero page margins.
 */
export interface Pagination {
  pushes: Record<string, number>;
  pages: number;
}

export function computePagination(doc: HTMLElement, pageHeight: number, margin: number): Pagination {
  const root = doc.getBoundingClientRect();
  // Ancestors may be scaled (dialogs animating in, zoomed previews).
  const k = doc.offsetWidth > 0 ? root.width / doc.offsetWidth || 1 : 1;
  const pushes: Record<string, number> = {};
  let end = 0;

  for (const col of doc.querySelectorAll<HTMLElement>("[data-cv-col]")) {
    const units = [...col.querySelectorAll<HTMLElement>("[data-cv-unit]")].map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.dataset.cvUnit ?? "", top: (r.top - root.top) / k, bottom: (r.bottom - root.top) / k, keep: el.hasAttribute("data-cv-keep") };
    });
    let shift = 0;
    for (let i = 0; i < units.length; ) {
      // A "keep" unit (a heading, an entry's title line) stays with what follows it.
      let j = i;
      while (units[j].keep && j + 1 < units.length) j++;
      const top = units[i].top + shift;
      const bottom = units[j].bottom + shift;
      const page = Math.floor((top + 0.5) / pageHeight);
      const limit = (page + 1) * pageHeight - margin;
      const fits = bottom - top <= pageHeight - 2 * margin;
      const alreadyAtTop = top <= page * pageHeight + margin + 1;
      let push = 0;
      if (bottom > limit + 0.5 && fits && !alreadyAtTop) push = (page + 1) * pageHeight + margin - top;
      // A gap wider than the margin carried it past the boundary into the next
      // page's top margin: start it at the margin, as print will.
      else if (page > 0 && fits && top < page * pageHeight + margin - 0.5) push = page * pageHeight + margin - top;
      if (push > 0) {
        pushes[units[i].id] = Math.round(push * 100) / 100;
        shift += push;
      }
      end = Math.max(end, units[j].bottom + shift);
      i = j + 1;
    }
  }
  const header = doc.querySelector<HTMLElement>(":scope > [data-cv-unit]");
  if (header) end = Math.max(end, (header.getBoundingClientRect().bottom - root.top) / k);
  return { pushes, pages: Math.max(1, Math.floor(Math.max(0, end - 1) / pageHeight) + 1) };
}

export function samePagination(a: Pagination, b: Pagination): boolean {
  if (a.pages !== b.pages) return false;
  const ka = Object.keys(a.pushes);
  if (ka.length !== Object.keys(b.pushes).length) return false;
  return ka.every((key) => Math.abs((b.pushes[key] ?? NaN) - a.pushes[key]) < 0.75);
}
