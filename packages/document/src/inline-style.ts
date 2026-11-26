const paragraphTags = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'td', 'th']);

export function safeInlineStyle(tagName: string, value: string): string | undefined {
  if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) return;
  const tag = tagName.toLowerCase();
  if (tag === 'span') {
    const fontSize = /^ *font-size *: *(12|14|16|18|24|32)px;? *$/i.exec(value);
    return fontSize ? `font-size: ${fontSize[1]}px` : undefined;
  }
  if (paragraphTags.has(tag)) {
    const align = /^ *text-align *: *(?:-webkit-)?(left|center|right);? *$/i.exec(value);
    return align ? `text-align: ${align[1].toLowerCase()}` : undefined;
  }
}
