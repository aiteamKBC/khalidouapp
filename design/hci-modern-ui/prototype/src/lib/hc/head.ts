/** Per-route head metadata for the design preview. */
export function pageHead(title: string, description: string) {
  const full = `${title} · Khaliduo Human Capital Studio`;
  return {
    meta: [
      { title: full },
      { name: "description", content: description },
      { property: "og:title", content: full },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  };
}
