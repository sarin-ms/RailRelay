export const archiveUrl = "https://sr.indianrailways.gov.in/documents/press-release/view/812";

export interface RailwayDocument {
  paragraphs: string[];
  rows: string[][];
}

function clean(value: string) {
  return value.replace(/&(?:nbsp|amp|ndash|mdash|quot|apos|#\d+|#x[\da-f]+);/gi, entity => {
    const name = entity.slice(1, -1).toLowerCase();
    const named: Record<string, string> = { nbsp: " ", amp: "&", ndash: "–", mdash: "—", quot: '"', apos: "'" };
    if (name in named) return named[name];
    const point = Number(name.replace(/^#x/, "0x").replace(/^#/, ""));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "";
  }).normalize("NFKC").replace(/[\u200b-\u200f\ufeff\u00ad]/g, "").replace(/\s+/g, " ").trim();
}

export async function releaseIds(response: Response) {
  // The first entries can be pinned. Never follow arbitrary URLs from a listing.
  const html = await response.text();
  const links = html.matchAll(/\bhref\s*=\s*["']\/documents\/press-release\/preview\/(\d{1,16})["']/gi);
  const ids = new Set(Array.from(links, link => link[1]));
  if (!ids.size) throw new Error("Southern Railway archive has no release links");
  return [...ids].sort((a, b) => Number(b) - Number(a));
}

export async function readDocument(response: Response): Promise<RailwayDocument> {
  const paragraphs: string[] = [];
  const rows: string[][] = [];
  const spans = new Map<number, { text: string; remaining: number }>();
  let row: string[] = [];
  let paragraph = "";
  let cell = "";
  let inCell = false;
  function carry() {
    while (spans.has(row.length)) {
      const index = row.length;
      const span = spans.get(index)!;
      row.push(span.text);
      if (--span.remaining <= 0) spans.delete(index);
    }
  }
  const reader = new HTMLRewriter()
    .on(".content table", { element() { spans.clear(); } })
    .on(".content tr", {
      element(element) {
        row = [];
        element.onEndTag(() => {
          carry();
          if (row.length) rows.push(row);
        });
      },
    })
    .on(".content td, .content th", {
      element(element) {
        carry();
        inCell = true;
        cell = "";
        const span = Math.min(500, Number(element.getAttribute("rowspan")));
        element.onEndTag(() => {
          const text = clean(cell);
          if (span > 1) spans.set(row.length, { text, remaining: span - 1 });
          row.push(text);
          inCell = false;
        });
      },
      text(chunk) { cell += chunk.text; },
    })
    .on(".content p, .content li", {
      element(element) {
        if (inCell) { cell += " "; return; }
        paragraph = "";
        element.onEndTag(() => {
          const text = clean(paragraph);
          if (text) paragraphs.push(text);
          paragraph = "";
        });
      },
      text(chunk) { if (!inCell) paragraph += chunk.text; },
    })
    .on(".content br", { element() { if (inCell) cell += " "; else paragraph += " "; } });
  await reader.transform(response).body?.pipeTo(new WritableStream());
  return { paragraphs, rows };
}
