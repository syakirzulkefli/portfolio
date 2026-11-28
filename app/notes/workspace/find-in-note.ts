// Next 15's Turbopack CSS-module parser rejects ::highlight(). Send these two
// browser-native rules directly in a style element; do not import them as CSS.
export const NOTE_FIND_STYLES = `
::highlight(syakir-note-find) { background-color: #fde68a; color: #242a36; }
::highlight(syakir-note-find-current) { background-color: #f59e0b; color: #191c21; text-decoration: underline; }
`;

export function findTextMatches(text: string, query: string) {
  const term = query.trim();
  if (!term) return [];
  const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  return Array.from(text.matchAll(pattern), match => ({ start: match.index!, end: match.index! + match[0].length }));
}

// Search rendered text, including phrases split by inline formatting or syntax colouring.
// Ranges paint highlights without rewriting HTML, Markdown, or editable content.
export function noteMatchRanges(root: HTMLElement, query: string): Range[] {
  if (!query.trim()) return [];
  const document = root.ownerDocument;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const segments: { node: Text; start: number; end: number }[] = [];
  let text = "";
  let previousBlock: Element | null = null;
  let next: Node | null;
  while ((next = walker.nextNode())) {
    const node = next as Text;
    const parent = node.parentElement;
    if (!parent || parent.closest('script,style,[aria-hidden="true"]')) continue;
    const block = parent.closest("p,li,pre,h1,h2,h3,h4,h5,h6,td,th,blockquote");
    if (segments.length && block !== previousBlock) text += "\n";
    previousBlock = block;
    const start = text.length;
    text += node.data;
    segments.push({ node, start, end: text.length });
  }
  return findTextMatches(text, query).flatMap(match => {
    const start = segments.find(segment => segment.start <= match.start && segment.end > match.start);
    const end = segments.find(segment => segment.start < match.end && segment.end >= match.end);
    if (!start || !end) return [];
    const range = document.createRange();
    range.setStart(start.node, match.start - start.start);
    range.setEnd(end.node, match.end - end.start);
    return [range];
  });
}
