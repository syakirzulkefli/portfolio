export type WritingAction = "bullet" | "numbered" | "code" | "remove-highlight";
export type TextEdit = { content: string; start: number; end: number };

export function formatMarkdown(content: string, start: number, end: number, action: Exclude<WritingAction, "remove-highlight">): TextEdit {
  start = Math.max(0, Math.min(start, content.length));
  end = Math.max(start, Math.min(end, content.length));
  if (action === "code") {
    const selected = content.slice(start, end);
    const fence = "`".repeat(Math.max(3, ...Array.from(selected.matchAll(/`+/g), match => match[0].length + 1)));
    const before = content.slice(0, start), after = content.slice(end);
    const gapBefore = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
    const gapAfter = after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
    const opening = `${gapBefore}${fence}\n`;
    const block = `${opening}${selected}${selected.endsWith("\n") ? "" : "\n"}${fence}${gapAfter}`;
    const cursor = start + opening.length;
    return { content: before + block + after, start: cursor, end: cursor + selected.length };
  }
  const first = start === 0 ? 0 : content.lastIndexOf("\n", start - 1) + 1;
  const last = content.indexOf("\n", end > start && content[end - 1] === "\n" ? end - 1 : end);
  const stop = last < 0 ? content.length : last;
  const lines = content.slice(first, stop).split("\n");
  const marker = action === "bullet" ? /^[ \t]*[-+*] / : /^[ \t]*\d+\. /;
  const remove = lines.filter(line => line.trim()).length > 0 && lines.filter(line => line.trim()).every(line => marker.test(line));
  let number = 0;
  const replacement = lines.map(line => {
    if (!line.trim() && lines.length > 1) return line;
    const indent = line.match(/^[ \t]*/)?.[0] ?? "";
    const body = line.slice(indent.length).replace(/^(?:[-+*]|\d+\.)[ \t]+/, "");
    return remove ? indent + body : `${indent}${action === "bullet" ? "-" : `${++number}.`} ${body}`;
  }).join("\n");
  const result = content.slice(0, first) + replacement + content.slice(stop);
  // For a single caret, keep typing at the same text position after inserting/removing its marker.
  const cursor = start + replacement.length - (stop - first);
  return { content: result, start: start === end ? Math.max(first, cursor) : first, end: start === end ? Math.max(first, cursor) : first + replacement.length };
}

function inCodeFence(content: string) {
  let fence: { character: string; length: number } | null = null;
  for (const line of content.split("\n")) {
    const match = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (!match) continue;
    if (!fence) fence = { character: match[1][0], length: match[1].length };
    else if (match[1][0] === fence.character && match[1].length >= fence.length && !match[2].trim()) fence = null;
  }
  return !!fence;
}

export function continueMarkdownList(content: string, start: number, end: number): TextEdit | null {
  if (start !== end) return null;
  const first = start === 0 ? 0 : content.lastIndexOf("\n", start - 1) + 1;
  if (inCodeFence(content.slice(0, first))) return null;
  const match = content.slice(first, start).match(/^([ \t]*)([-+*]|\d+\.)([ \t]+)(.*)$/);
  if (!match) return null;
  const last = content.indexOf("\n", start), stop = last < 0 ? content.length : last;
  if (!match[4].trim() && !content.slice(start, stop).trim()) {
    return { content: content.slice(0, first) + content.slice(stop), start: first, end: first };
  }
  const marker = /^\d/.test(match[2]) ? `${Number.parseInt(match[2], 10) + 1}.` : match[2];
  const insert = `\n${match[1]}${marker} `;
  const cursor = start + insert.length;
  return { content: content.slice(0, start) + insert + content.slice(end), start: cursor, end: cursor };
}
