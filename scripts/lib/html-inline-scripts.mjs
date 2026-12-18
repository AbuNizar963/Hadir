/**
 * Extract non-empty inline script bodies from an HTML document.
 *
 * A forward-only scanner is used instead of a backtracking regular expression.
 * Tag searches compare ASCII characters without changing the source string,
 * preserving offsets even when the document contains non-ASCII text.
 */

function isWhitespace(character) {
  return character === " " ||
    character === "\t" ||
    character === "\n" ||
    character === "\r" ||
    character === "\f";
}

function asciiLowerCode(code) {
  return code >= 65 && code <= 90 ? code + 32 : code;
}

function matchesAsciiCaseInsensitive(input, position, expected) {
  if (position + expected.length > input.length) return false;

  for (let offset = 0; offset < expected.length; offset += 1) {
    if (
      asciiLowerCode(input.charCodeAt(position + offset)) !==
      expected.charCodeAt(offset)
    ) {
      return false;
    }
  }

  return true;
}

function indexOfAsciiCaseInsensitive(input, expected, start) {
  const lastPossibleStart = input.length - expected.length;

  for (let index = start; index <= lastPossibleStart; index += 1) {
    if (matchesAsciiCaseInsensitive(input, index, expected)) return index;
  }

  return -1;
}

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
    while (index < end && (html[index] === "/" || isWhitespace(html[index]))) {
      index += 1;
    }

    const nameStart = index;
    while (
      index < end &&
      html[index] !== "=" &&
      html[index] !== "/" &&
      html[index] !== ">" &&
      !isWhitespace(html[index])
    ) {
      index += 1;
    }

    if (index === nameStart) {
      index += 1;
      continue;
    }

    const attributeName = html.slice(nameStart, index).toLowerCase();
    if (attributeName === "src") return true;

    while (index < end && isWhitespace(html[index])) index += 1;

    if (html[index] !== "=") continue;
    index += 1;

    while (index < end && isWhitespace(html[index])) index += 1;

    const quote = html[index] === "\"" || html[index] === "'"
      ? html[index]
      : null;

    if (quote !== null) {
      index += 1;
      while (index < end && html[index] !== quote) index += 1;
      if (index < end) index += 1;
    } else {
      while (index < end && !isWhitespace(html[index]) && html[index] !== ">") {
        index += 1;
      }
    }
  }

  return false;
}

function findClosingScriptTag(html, start) {
  let candidate = indexOfAsciiCaseInsensitive(html, "</script", start);

  while (candidate !== -1) {
    const boundary = html[candidate + 8];
    if (
      boundary === ">" ||
      boundary === "/" ||
      boundary === undefined ||
      isWhitespace(boundary)
    ) {
      return candidate;
    }

    candidate = indexOfAsciiCaseInsensitive(html, "</script", candidate + 8);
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

  const inlineScripts = [];
  let cursor = 0;

  while (cursor < html.length) {
    const commentStart = html.indexOf("<!--", cursor);
    const scriptStart = indexOfAsciiCaseInsensitive(html, "<script", cursor);

    if (commentStart !== -1 && (scriptStart === -1 || commentStart < scriptStart)) {
      const commentEnd = html.indexOf("-->", commentStart + 4);
      if (commentEnd === -1) break;
      cursor = commentEnd + 3;
      continue;
    }

    if (scriptStart === -1) break;

    const nameBoundary = html[scriptStart + 7];
    if (
      nameBoundary !== ">" &&
      nameBoundary !== undefined &&
      !isWhitespace(nameBoundary)
    ) {
      cursor = scriptStart + 1;
      continue;
    }

    const openingTagEnd = findTagEnd(html, scriptStart + 7);
    if (openingTagEnd === -1) break;

    const closingTagStart = findClosingScriptTag(html, openingTagEnd + 1);
    if (closingTagStart === -1) break;

    const closingTagEnd = html.indexOf(">", closingTagStart + 8);
    if (closingTagEnd === -1) break;

    const hasSrc = hasSourceAttribute(html, scriptStart + 7, openingTagEnd);
    const body = html.slice(openingTagEnd + 1, closingTagStart);

    if (!hasSrc && body.length > 0) inlineScripts.push(body);

    cursor = closingTagEnd + 1;
  }

  return inlineScripts;
}
