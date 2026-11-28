"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { noteMatchRanges } from "./find-in-note";

const ALL = "syakir-note-find";
const CURRENT = "syakir-note-find-current";

export function useNoteFind(root: RefObject<HTMLElement | null>, query: string, contentKey: string) {
  const ranges = useRef<Range[]>([]);
  const index = useRef(0);
  const [result, setResult] = useState({ current: 0, total: 0 });
  const registry = () => typeof CSS !== "undefined" && typeof Highlight !== "undefined" ? CSS.highlights : null;
  const show = (position: number) => {
    const matches = ranges.current;
    if (!matches.length) return;
    index.current = (position + matches.length) % matches.length;
    const range = matches[index.current];
    const highlights = registry();
    if (highlights) {
      const selected = new Highlight(range);
      selected.priority = 1;
      highlights.set(CURRENT, selected);
    }
    const current = index.current + 1;
    setResult(previous => previous.current === current && previous.total === matches.length ? previous : { current, total: matches.length });
    // Scroll the reading area and code blocks while leaving focus in the search field.
    const target = range.startContainer.parentElement;
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const pre = target?.closest("pre");
    if (pre) {
      const hit = range.getBoundingClientRect(), box = pre.getBoundingClientRect();
      if (hit.left < box.left || hit.right > box.right) pre.scrollLeft += hit.left - box.left - 24;
    }
  };
  useEffect(() => {
    const highlights = registry();
    const update = (reset = false) => {
      highlights?.delete(ALL); highlights?.delete(CURRENT);
      ranges.current = root.current ? noteMatchRanges(root.current, query) : [];
      if (reset || index.current >= ranges.current.length) index.current = 0;
      if (ranges.current.length) {
        if (highlights) {
          const all = new Highlight();
          ranges.current.forEach(range => all.add(range));
          highlights.set(ALL, all);
        }
        show(index.current);
      } else setResult(previous => previous.total === 0 && previous.current === 0 ? previous : { current: 0, total: 0 });
    };
    update(true);
    // Markdown preview is rendered asynchronously; rebuild ranges when it arrives.
    const observer = new MutationObserver(() => update());
    if (root.current && query.trim()) observer.observe(root.current, { childList: true, characterData: true, subtree: true });
    return () => { observer.disconnect(); highlights?.delete(ALL); highlights?.delete(CURRENT); };
    // contentKey also resets results when the note or reading mode changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, query, contentKey]);
  return { ...result, move: (step: number) => show(index.current + step) };
}
