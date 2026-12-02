import { clampLines, wrapText, type Measure } from "@/lib/emergencyPrint";
import { yearPictureName, type YearLine } from "@/lib/yearReview";
import { shareFile } from "./fileShare";

// "Mon année" as a picture to share (WhatsApp, a status…): a vertical card in
// the app's own colours, the ink-black of its icon with the lime glow rising
// from the bottom, the year as the one big thing, the sentences under it. Drawn
// on the device, offline; shared like any file (services/fileShare.ts).

export const YEAR_PICTURE = { width: 1080, height: 1920 };
const FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
const INK = "#0b0c10";
const LIME = "#c6ff4d";
const WHITE = "#f3f4f6";
const GREY = "#9aa0aa";

export type YearPictureContent = {
  appName: string;
  /** "Mon année", as the title says it. */
  title: string;
  year: number;
  lines: YearLine[];
  /** The app's web address, without "https://"; empty when there is none to give. */
  address: string;
};

/** The picture's bytes (PNG). */
export async function drawYearPicture(content: YearPictureContent): Promise<ArrayBuffer> {
  const { width, height } = YEAR_PICTURE;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  const font = (size: number, weight = 400, color = WHITE, style = ""): Measure => {
    ctx.font = `${style ? `${style} ` : ""}${weight} ${size}px ${FAMILY}`;
    ctx.fillStyle = color;
    return (text) => ctx.measureText(text).width;
  };
  ctx.textBaseline = "top";

  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, width, height);
  // The icon's glow, rising from the bottom edge.
  const glow = ctx.createRadialGradient(width / 2, height * 1.04, 0, width / 2, height * 1.04, width * 0.95);
  glow.addColorStop(0, "rgba(198, 255, 77, 0.55)");
  glow.addColorStop(1, "rgba(198, 255, 77, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  const x = 96;
  const inner = width - 2 * x;

  // The app's name, "Agny" in italic lime like the app's own wordmark.
  const [first, ...rest] = content.appName.split(" ");
  const nameMeasure = font(48, 800);
  ctx.fillText(`${first} `, x, 110);
  const shift = nameMeasure(`${first} `);
  if (rest.length) {
    font(48, 800, LIME, "italic");
    ctx.fillText(rest.join(" "), x + shift, 110);
  }

  // The memorable part: the year, big, in lime, under the title.
  font(84, 700);
  ctx.fillText(content.title, x, 250);
  let yearSize = 400;
  let measure = font(yearSize, 800, LIME);
  while (yearSize > 200 && measure(String(content.year)) > inner) measure = font((yearSize -= 10), 800, LIME);
  ctx.fillText(String(content.year), x - 12, 330);

  // The sentences, as large as the room allows; the last ones dropped when even the smallest size does not fit.
  const top = 330 + yearSize + 70;
  const bottom = height - 220;
  const bullet = 14;
  const textWidth = inner - bullet - 36;
  const layout = (size: number) => {
    const lineHeight = Math.round(size * 1.28);
    const gap = Math.round(size * 0.55);
    const measureLine = font(size, 500);
    const blocks: string[][] = [];
    let used = 0;
    for (const line of content.lines) {
      const wrapped = clampLines(wrapText(line.text, textWidth, measureLine), 3, textWidth, measureLine);
      const next = wrapped.length * lineHeight + (blocks.length ? gap : 0);
      if (used + next > bottom - top) break;
      blocks.push(wrapped);
      used += next;
    }
    return { blocks, lineHeight, gap, all: blocks.length === content.lines.length };
  };
  let size = 60;
  let placed = layout(size);
  while (!placed.all && size > 40) placed = layout((size -= 2));

  let y = top;
  for (const block of placed.blocks) {
    ctx.fillStyle = LIME;
    ctx.beginPath();
    ctx.arc(x + bullet / 2, y + size * 0.62, bullet / 2, 0, Math.PI * 2);
    ctx.fill();
    font(size, 500, WHITE);
    block.forEach((line, index) => ctx.fillText(line, x + bullet + 36, y + index * placed.lineHeight));
    y += block.length * placed.lineHeight + placed.gap;
  }

  if (content.address) {
    measure = font(40, 600, GREY);
    ctx.textAlign = "left";
    ctx.fillText(clampLines([content.address], 1, inner, measure)[0], x, height - 150);
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("no picture");
  return blob.arrayBuffer();
}

/** The picture, shared or saved like any file. */
export async function shareYearPicture(content: YearPictureContent) {
  const bytes = await drawYearPicture(content);
  return shareFile(yearPictureName(content.year), bytes, "image/png", `${content.title} ${content.year}`);
}
