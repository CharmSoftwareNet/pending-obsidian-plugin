export interface Reference {
  type: "task" | "list";
  id: string;
}

const syntax = /^(task|list):\s*([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i;

export function parseReference(source: string): Reference | null {
  const match = syntax.exec(source.trim());
  if (!match) return null;
  return { type: match[1].toLowerCase() as Reference["type"], id: match[2].toLowerCase() };
}

export function markdownReference(reference: Reference): string {
  return `\`\`\`pending\n${reference.type}: ${reference.id}\n\`\`\``;
}
