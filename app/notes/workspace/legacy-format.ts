import type { Editor } from "@tiptap/core";
import type { WritingAction } from "./writing";

export function formatLegacy(editor: Editor, action: WritingAction) {
  const chain = editor.chain();
  switch (action) {
    // Extending an empty range removes the highlight under the caret, while
    // preserving the selection, other marks, images, and all text.
    case "remove-highlight": return chain.unsetMark("highlight", { extendEmptyMarkRange: true }).run();
    case "bullet": return chain.toggleBulletList().run();
    case "numbered": return chain.toggleOrderedList().run();
    case "code": return chain.toggleCodeBlock().run();
  }
}
