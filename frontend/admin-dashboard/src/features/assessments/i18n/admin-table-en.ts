// Spec 019 part C: strings of the shared list pieces (filter bar, table,
// selection, pager), in English. admin-table-ar.ts has the same keys (typed
// by TableStrings). Numbers stay Western digits in both languages.

export const tableEn = {
  lang: "en" as "en" | "ar",
  filters: "Filters",
  search: "Search",
  from: "From",
  to: "To",
  dateFormat: "Day/month/year",
  maxRange: (days: number) => `At most ${days} days.`,
  reset: "Reset filters",
  updating: "Updating…",
  loading: "Loading…",

  sortHint: "Select to sort",

  selected: (count: number) => `${count} selected`,
  clearSelection: "Clear selection",
  selectPage: "Select every row on this page",
  selectRow: (name: string) => `Select ${name}`,

  pageOf: (page: number, pages: number, total: number) =>
    `Page ${page} of ${pages} (${total} in all)`,
  previousPage: "Previous page",
  nextPage: "Next page",
  pagination: "Pages",

  filteredBy: (filters: string) => `Filtered by ${filters}.`,
  tryOtherFilters: "Try other filters, or reset them to see everything.",
  loadFailed: (subject: string) => `Couldn't load ${subject}.`,
  refreshFailed: (subject: string) => `Couldn't refresh ${subject}. Showing the last loaded copy.`,
  serverSilent: "The server didn't answer. Check your connection and try again.",
  tryAgain: "Try again",
  close: "Close",
};

export type TableStrings = typeof tableEn;
