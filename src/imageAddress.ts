export interface ImageAddress {
  fileId: string;
  /** The document the image was uploaded to. */
  documentId: string | undefined;
}

/**
 * Reads a Lexful image address, like
 * https://api.us.lexful.app/v1/files/<file id>?e=<document id>&a=<account id>
 *
 * Returns undefined for anything else. This has to stay strict: it decides which
 * addresses get your sign-in token, and a document can contain any address at all.
 */
export function parseImageAddress(address: string, baseUrl: string): ImageAddress | undefined {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  const base = new URL(baseUrl);
  if (url.origin !== base.origin || url.username || url.password) {
    return undefined;
  }
  const fileId = url.pathname.startsWith(`${base.pathname}/files/`)
    ? url.pathname.slice(`${base.pathname}/files/`.length)
    : "";
  if (!isId(fileId)) {
    return undefined;
  }
  const documentId = url.searchParams.get("e") ?? "";
  return { fileId, documentId: isId(documentId) ? documentId : undefined };
}

function isId(text: string): boolean {
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(text);
}

/** Works out the image type from the first few bytes, or undefined if it isn't an image we know. */
export function detectImageType(bytes: Uint8Array): string | undefined {
  const start = Buffer.from(bytes.subarray(0, 12)).toString("latin1");
  if (start.startsWith("\x89PNG")) return "image/png";
  if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (start.startsWith("GIF8")) return "image/gif";
  if (start.startsWith("RIFF") && start.slice(8) === "WEBP") return "image/webp";
  if (start.startsWith("BM")) return "image/bmp";
  if (start.slice(4) === "ftypavif") return "image/avif";
  return undefined;
}
