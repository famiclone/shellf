export interface SearchableItem {
  title: string;
  altTitle?: string | null;
  canonicalTitle?: string | null;
  catalogId?: string | null;
  group?: { name?: string | null; slug?: string | null } | null;
  scrapedMetadata?: { releaseDate?: string | null } | null;
  itemTags?: Array<{ tag?: { name?: string | null } | null }> | null;
}

function normalizeCompact(value: string): string {
  return value.toLowerCase().replace(/[\s\-_]+/g, "");
}

/**
 * Multi-term AND search across title, altTitle, catalog code,
 * release year/date, genres/tags, and group/platform name.
 */
export function matchesItemSearch(item: SearchableItem, rawQuery: string): boolean {
  const terms = rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (terms.length === 0) return true;

  const textFields = [
    item.title,
    item.altTitle ?? "",
    item.canonicalTitle ?? "",
    item.catalogId ?? "",
    item.scrapedMetadata?.releaseDate ?? "",
    item.group?.name ?? "",
    item.group?.slug ?? "",
    ...(item.itemTags ?? []).map((it) => it.tag?.name ?? ""),
  ].map((s) => s.toLowerCase());

  const compactCode = normalizeCompact(item.catalogId ?? "");
  const compactQuery = normalizeCompact(rawQuery);
  if (compactQuery.length >= 3 && compactCode && compactCode.includes(compactQuery)) {
    return true;
  }

  return terms.every((term) => {
    const compactTerm = normalizeCompact(term);
    if (textFields.some((field) => field.includes(term))) return true;
    if (compactTerm && compactCode && compactCode.includes(compactTerm)) return true;
    return false;
  });
}
