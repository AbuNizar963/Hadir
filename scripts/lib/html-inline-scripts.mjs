/**
 * Extract non-empty inline script bodies from an HTML document.
 *
 * The scanner advances monotonically through the source. It avoids regular
 * expressions and repeated searches over the remaining document, keeping the
 * work linear in the input size (apart from constant-size tag comparisons).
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

function findNextScriptStart(html, start) {
  let index = start;

  while (index < html.length) {
    if (
      html[index] === "<" &&
      html[index + 1] === "!" &&
      html[index + 2] === "-" &&
      html[index + 3] === "-"
    ) {
      index += 4;

      while (
        index + 2 < html.length &&
        !(
          html[index] === "-" &&
          html[index + 1] === "-" &&
          html[index + 2] === ">"
        )
      ) {
        index += 1;
      }

      if (index + 2 >= html.length) return -1;
      index += 3;
      continue;
    }

    if (
      html[index] === "<" &&
      matchesAsciiCaseInsensitive(html, index, "<script")
    ) {
      const boundary = html[index + 7];
      if (
        boundary === ">" ||
        boundary === undefined ||
        isWhitespace(boundary)
      ) {
        return index;
      }
    }

    index += 1;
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
  let index = start;

  while (index < html.length) {
    if (
      html[index] === "<" &&
      matchesAsciiCaseInsensitive(html, index, "</script")
    ) {
      const boundary = html[index + 8];
      if (
        boundary === ">" ||
        boundary === "/" ||
        boundary === undefined ||
        isWhitespace(boundary)
      ) {
        return index;
      }
    }

    index += 1;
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
    const scriptStart = findNextScriptStart(html, cursor);
    if (scriptStart === -1) break;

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
