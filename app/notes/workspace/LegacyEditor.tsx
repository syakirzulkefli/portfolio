"use client";

import { useImperativeHandle, type Ref } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Highlight from "@tiptap/extension-highlight";
import { formatLegacy } from "./legacy-format";
import type { WritingAction } from "./writing";

export type LegacyEditorHandle = { insertLink: (href: string, label: string) => void; format: (action: WritingAction) => void };

// Compatibility editor, loaded only when writing an existing HTML note.
// Opening a note never converts it or emits a save. Keep the same schema as its original editor.
export default function LegacyEditor({ source, onChange, editorRef }: {
  source: string; onChange: (content: string) => void; editorRef: Ref<LegacyEditorHandle>;
}) {
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [StarterKit.configure({ link: { openOnClick: false } }), Image, Highlight.configure({ multicolor: true })],
    content: source,
    editorProps: { attributes: { role: "textbox", "aria-label": "Note content", "aria-multiline": "true" } },
    onUpdate: ({ editor: instance }) => onChange(instance.getHTML()),
  });
  useImperativeHandle(editorRef, () => ({
    format: (action) => {
      if (!editor) return;
      formatLegacy(editor, action);
      editor.commands.focus();
    },
    insertLink: (href, label) => {
      editor?.chain().focus().insertContent({ type: "text", text: label, marks: [{ type: "link", attrs: { href } }] }).run();
    },
  }), [editor]);
  return <EditorContent editor={editor} />;
}
