import { fromHtml } from "hast-util-from-html";
import { defaultSchema, sanitize } from "hast-util-sanitize";
import { toHtml } from "hast-util-to-html";
import type { Root, RootContent } from "hast";

const colour = /^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([\d\s.,%+-]+\)|[a-z]+)$/i;
const allowedStyles: Record<string, RegExp> = {
  color: colour, "background-color": colour, background: colour,
  "text-align": /^(?:left|right|center|justify|start|end)$/i,
  "font-weight": /^(?:normal|bold|[1-9]00)$/i,
  "font-style": /^(?:normal|italic|oblique)$/i,
  "text-decoration": /^(?:none|underline|line-through|overline)(?: (?:underline|line-through|overline))*$/i,
};
function clean(node: Root | RootContent) {
  if (node.type === "element") {
    const properties = node.properties;
    if (typeof properties.style === "string") {
      properties.style = properties.style.split(";").flatMap(declaration => {
        const match = declaration.match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
        if (!match) return [];
        const property = match[1].toLowerCase(), value = match[2];
        return allowedStyles[property]?.test(value) ? [`${property}:${value}`] : [];
      }).join(";");
    }
    if (node.tagName === "img" && typeof properties.src === "string" && /^data:/i.test(properties.src) && !/^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(properties.src)) delete properties.src;
    if (node.tagName === "a" && properties.target === "_blank") properties.rel = ["noopener", "noreferrer"];
  }
  if ("children" in node) node.children.forEach(clean);
}

// Parse and sanitize for display only. The saved source and exported notes stay intact.
export function sanitizeNoteHtml(source: string): string {
  const tree = fromHtml(source, { fragment: true });
  clean(tree);
  return toHtml(sanitize(tree, {
    ...defaultSchema,
    tagNames: [...(defaultSchema.tagNames ?? []), "mark"],
    attributes: {
      ...defaultSchema.attributes,
      "*": [...(defaultSchema.attributes?.["*"] ?? []), "style"],
      a: [...(defaultSchema.attributes?.a ?? []), ["target", "_blank", "_self"], "rel"],
      mark: ["style", "dataColor", "dataHighlightColor"],
      pre: [["className", /^language-[a-z0-9_-]+$/i]],
    },
    protocols: { ...defaultSchema.protocols, src: ["http", "https", "data"], href: ["http", "https", "mailto"] },
  }));
}
