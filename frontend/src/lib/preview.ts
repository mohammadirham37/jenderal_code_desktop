/** Files the editor shows as a read-only preview instead of text. */
export type PreviewKind = "docx" | "sheet" | "pptx" | "pdf" | "image";

const BY_EXT: Record<string, PreviewKind> = {
  docx: "docx",
  xlsx: "sheet",
  xlsm: "sheet",
  xls: "sheet",
  ods: "sheet",
  pptx: "pptx",
  pdf: "pdf",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  bmp: "image",
  ico: "image",
  avif: "image",
  svg: "image",
};

export function previewKind(path: string): PreviewKind | null {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null;
  return BY_EXT[name.slice(dot + 1).toLowerCase()] ?? null;
}

export function imageMime(path: string): string {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "svg") return "image/svg+xml";
  if (ext === "jpg") return "image/jpeg";
  if (ext === "ico") return "image/x-icon";
  return `image/${ext}`;
}
