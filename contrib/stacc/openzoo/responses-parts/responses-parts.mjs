/**
 * Flatten Responses API content parts into chat-completions turns.
 * x402-tokens commit 57a7dd4, 2026-09-22, mac2 ~/oz/x402-tokens.
 * Harnesses send tool results as content-part arrays; String(array) is
 * "[object Object]", so the model never sees the tool output.
 */

export function flattenParts(parts) {
  if (typeof parts === "string") return { text: parts, images: [] };
  if (!Array.isArray(parts)) return { text: parts == null ? "" : JSON.stringify(parts), images: [] };
  const texts = [];
  const images = [];
  for (const seg of parts) {
    if (typeof seg === "string") {
      texts.push(seg);
      continue;
    }
    if (!seg || typeof seg !== "object") continue;
    if (seg.type === "input_image" || seg.type === "image_url") {
      const url = typeof seg.image_url === "string" ? seg.image_url : seg.image_url?.url;
      if (typeof url === "string" && url) images.push(url);
      continue;
    }
    if (typeof seg.text === "string") {
      texts.push(seg.text);
      continue;
    }
    texts.push(JSON.stringify(seg));
  }
  return { text: texts.join(""), images };
}

export function chatContent(text, images) {
  if (!images.length) return text;
  const parts = [];
  if (text) parts.push({ type: "text", text });
  for (const url of images) parts.push({ type: "image_url", image_url: { url } });
  return parts;
}

/** Tool turns are text-only; images ride in a following user turn. */
export function functionCallOutputTurns(part) {
  const { text, images } = flattenParts(part.output ?? "");
  const toolTurn = {
    role: "tool",
    tool_call_id: part.call_id,
    content: images.length && !text ? "[image output attached below]" : text,
  };
  if (!images.length) return [toolTurn];
  return [toolTurn, { role: "user", content: chatContent("", images) }];
}

