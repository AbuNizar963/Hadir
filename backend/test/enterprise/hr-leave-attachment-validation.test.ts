import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidHrLeaveAttachmentPayload } from "../../src/hr-leaves";

const bytes = (value: string) => new TextEncoder().encode(value).buffer;

test("leave attachment validation checks PDF, JPEG, PNG and WebP signatures", () => {
  assert.equal(isValidHrLeaveAttachmentPayload("application/pdf", bytes("%PDF-1.7 document")), true);
  assert.equal(isValidHrLeaveAttachmentPayload("image/jpeg", new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer), true);
  assert.equal(isValidHrLeaveAttachmentPayload("image/png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).buffer), true);
  assert.equal(isValidHrLeaveAttachmentPayload("image/webp", bytes("RIFF0000WEBPdata")), true);
});

test("leave attachment validation rejects MIME spoofing and malformed document packages", () => {
  assert.equal(isValidHrLeaveAttachmentPayload("application/pdf", bytes("<html>not a PDF</html>")), false);
  assert.equal(isValidHrLeaveAttachmentPayload("image/png", bytes("%PDF-1.7")), false);
  assert.equal(isValidHrLeaveAttachmentPayload("image/gif", bytes("GIF89a")), false);
  assert.equal(isValidHrLeaveAttachmentPayload("application/vnd.openxmlformats-officedocument.wordprocessingml.document", new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new TextEncoder().encode("random zip")]).buffer), false);
});

test("leave attachment validation requires a DOCX package with Word document parts", () => {
  const validDocxDirectory = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new TextEncoder().encode("...[Content_Types].xml...word/document.xml")]).buffer;
  assert.equal(
    isValidHrLeaveAttachmentPayload(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      validDocxDirectory,
    ),
    true,
  );
});
