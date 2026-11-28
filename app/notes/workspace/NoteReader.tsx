"use client";

import NoteContent from "../NoteContent";
import MdxPreviewClient from "../mdx/MdxPreviewClient";
import { memo } from "react";

export default memo(function NoteReader({ source, html }: { source: string; html: boolean }) {
  return html ? <NoteContent source={source} /> : <MdxPreviewClient source={source} />;
});
