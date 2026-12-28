// Glyphs follow the V35 desktop prototype symbols (docs/prototype/v35/fixtures.js).
const paths = {
  sidebar: "M3 4h18v16H3z M9 4v16",
  chevron: "M6 9l6 6 6-6",
  search: "M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0 M20 20l-3.4-3.4",
  spark: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z",
  plus: "M12 5v14 M5 12h14",
  clip: "M21.4 11.6l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7L9.4 18a2 2 0 0 1-2.8-2.8l8.5-8.5",
  sendUp: "M12 19V5 M5 12l7-7 7 7",
  close: "M18 6L6 18 M6 6l12 12",
  arrowLeft: "M19 12H5 M12 19l-7-7 7-7",
  appearance: "M12 3v2 M12 19v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M3 12h2 M19 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4 M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
} as const;

export function Icon({ name }: { readonly name: keyof typeof paths }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>;
}
