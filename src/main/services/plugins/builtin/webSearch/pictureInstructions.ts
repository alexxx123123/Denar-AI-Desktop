/** Compact research guidance; image addresses are source evidence, never generated guesses. */
export const PICTURE_INSTRUCTIONS = `## Efficient research and pictures

Use search for current facts first; batch independent comparisons in one web_search call when possible. Fetch only the most useful sources that need more detail, in a single web_fetch batch. Reuse earlier citation results; do not search or fetch the same thing again without a reason. Prefer lightweight search and fetch to opening the interactive browser. Use the browser for missing evidence, dynamic pages, or user-requested interaction. Stop when the evidence answers the question; never sacrifice accuracy to a fixed call count.

Show pictures when explicitly requested or clearly useful. Use already retrieved page image candidates or direct image URLs from sources; they are unverified until you have checked their relevance. Do not launch a separate browser session for every picture. If needed, make one targeted follow-up for missing images, then proceed with available evidence. Never invent image URLs or use unrelated photos.

For a multi-item comparison show pictures in a responsive Grid of Cards when render_ui is available; otherwise put consecutive Markdown images outside the specification table, with descriptive alt text. Keep tables textual. Copy verified image addresses exactly. Link to the source where possible and label unavailable images honestly.`
