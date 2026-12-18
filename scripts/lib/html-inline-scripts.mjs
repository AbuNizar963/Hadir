/**
 * Extract non-empty inline script bodies from an HTML document.
 *
 * This deliberately uses a forward-only scanner instead of a backtracking
 * regular expression. Each character is inspected a bounded number of times,
 * so untrusted or unexpectedly large build output cannot trigger regex
 * catastrophic backtracking during production validation.
 */

function findTagEnd(html, start) {
  let quote = null;

  for (let index = start; index < html.length; index += 1) {
    const character = html[index];

    if (quote !== null) {
      if (character === quote) quote = null;
      continue;
    }

    if (character === "\"" || character === "'") {
      quote = character;
    } else if (character === ">") {
      return index;
    }
  }

  return -1;
}

function hasSourceAttribute(html, start, end) {
  let index = start;

  while (index < end) {
    while (index < end && (html[index] === "/" || /\s/.test(html[index]))) {
      index += 1;
    }

    const nameStart = index;
    while (
      index < end &&
      html[index] !== "=" &&
      html[index] !== "/" &&
      html[index] !== ">" &&
      !/\s/.test(html[index])
    ) {
      index += 1;
    }

    if (index === nameStart) {
      index += 1;
      continue;
    }

    const attributeName = html.slice(nameStart, index).toLowerCase();
    if (attributeName === "src") return true;

    while (index < end && /\s/.test(html[index])) index += 1;

    if (html[index] !== "=") continue;
    index += 1;

    while (index < end && /\s/.test(html[index])) index += 1;

    const quote = html[index] === "\"" || html[index] === "'"
      ? html[index]
      : null;

    if (quote !== null) {
      index += 1;
      while (index < end && html[index] !== quote) index += 1;
      if (index < end) index += 1;
    } else {
      while (index < end && !/\s/.test(html[index]) && html[index] !== ">") {
        index += 1;
      }
    }
  }

  return false;
}

function findClosingScriptTag(lowerHtml, start) {
  let candidate = lowerHtml.indexOf("</script", start);

  while (candidate !== -1) {
    const boundary = lowerHtml[candidate + 8];
    if (
      boundary === ">" ||
      boundary === "/" ||
      boundary === undefined ||
      /\s/.test(boundary)
    ) {
      return candidate;
    }

    candidate = lowerHtml.indexOf("</script", candidate + 8);
  }

  return -1;
}

/**
 * Return inline script bodies that require CSP hash validation.
 *
 * Script elements with a src attribute are external and are intentionally
 * excluded. HTML comments are skipped so examples in comments are not treated
 * as executable scripts.
 */
export function extractInlineScripts(html) {
  if (typeof html !== "string" || html.length === 0) return [];

  const lowerHtml = html.toLowerCase();
  const inlineScripts = [];
  let cursor = 0;

  while (cursor < html.length) {
    const commentStart = lowerHtml.indexOf("<!--", cursor);
    const scriptStart = lowerHtml.indexOf("<script", cursor);

    if (commentStart !== -1 && (scriptStart === -1 || commentStart < scriptStart)) {
      const commentEnd = lowerHtml.indexOf("-->", commentStart + 4);
      if (commentEnd === -1) break;
      cursor = commentEnd + 3;
      continue;
    }

    if (scriptStart === -1) break;

    const nameBoundary = lowerHtml[scriptStart + 7];
    if (nameBoundary !== ">" && nameBoundary !== undefined && !/\s/.test(nameBoundary)) {
      cursor = scriptStart + 1;
      continue;
    }

    const openingTagEnd = findTagEnd(html, scriptStart + 7);
    if (openingTagEnd === -1) break;

    const closingTagStart = findClosingScriptTag(lowerHtml, openingTagEnd + 1);
    if (closingTagStart === -1) break;

    const closingTagEnd = lowerHtml.indexOf(">", closingTagStart + 8);
    if (closingTagEnd === -1) break;

    const hasSrc = hasSourceAttribute(html, scriptStart + 7, openingTagEnd);
    const body = html.slice(openingTagEnd + 1, closingTagStart);

    if (!hasSrc && body.length > 0) inlineScripts.push(body);

    cursor = closingTagEnd + 1;
  }

  return inlineScripts;
}
