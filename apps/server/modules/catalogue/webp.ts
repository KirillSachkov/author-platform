import { showcaseImageBytes } from "../../../../packages/contracts/showcase.js";

/** A still WebP of the stated size without EXIF, XMP or a colour profile.
 *  Those chunks can name a person, a place or a path on the author's disk. */
export function webpProblem(
  bytes: Buffer,
  stated: { width: number; height: number },
) {
  const broken = "Картинка не похожа на WebP";
  if (bytes.length > showcaseImageBytes) return "Картинка больше 96 КиБ";
  if (
    bytes.length < 30 ||
    bytes.toString("latin1", 0, 4) !== "RIFF" ||
    bytes.toString("latin1", 8, 12) !== "WEBP" ||
    bytes.readUInt32LE(4) + 8 !== bytes.length
  )
    return broken;
  let size: [number, number] | undefined;
  for (let at = 12; at < bytes.length;) {
    if (at + 8 > bytes.length) return broken;
    const type = bytes.toString("latin1", at, at + 4);
    const length = bytes.readUInt32LE(at + 4);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (body.length !== length) return broken;
    if (type === "VP8X" && length >= 10)
      size ??= [body.readUIntLE(4, 3) + 1, body.readUIntLE(7, 3) + 1];
    else if (type === "VP8 " && length >= 10)
      size ??= [body.readUInt16LE(6) & 0x3fff, body.readUInt16LE(8) & 0x3fff];
    else if (type === "VP8L" && length >= 5) {
      const bits = body.readUInt32LE(1);
      size ??= [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    } else if (type !== "ALPH")
      return "В картинке есть метаданные или анимация, сохрани её без них";
    at += 8 + length + (length % 2);
  }
  if (!size) return broken;
  return size[0] === stated.width && size[1] === stated.height
    ? undefined
    : `Размер картинки ${size[0]}×${size[1]}, в издании указан другой`;
}
