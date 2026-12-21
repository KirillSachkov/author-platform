import { crc32 } from "node:zlib";

// Check container structure without decoding untrusted pixel data.
// The transport still owns the final verdict on codec support.
function photoSize(width: number, height: number) {
  return (
    Math.min(width, height) > 0 &&
    width + height <= 10000 &&
    Math.max(width, height) <= 20 * Math.min(width, height)
  );
}

function png(bytes: Buffer) {
  if (!bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    return false;
  let pixels = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const chunk = bytes.toString("latin1", offset + 4, offset + 8);
    const end = offset + 8 + length;
    if (
      end + 4 > bytes.length ||
      crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)
    )
      return false;
    if (offset === 8) {
      if (
        chunk !== "IHDR" ||
        length !== 13 ||
        !photoSize(
          bytes.readUInt32BE(offset + 8),
          bytes.readUInt32BE(offset + 12),
        )
      )
        return false;
    } else if (chunk === "IHDR") return false;
    if (chunk === "IDAT" && length) pixels = true;
    if (chunk === "IEND") return !length && pixels && end + 4 === bytes.length;
    offset = end + 4;
  }
  return false;
}

function jpeg(data: Buffer) {
  if (
    data.length < 16 ||
    data.readUInt16BE() !== 0xffd8 ||
    data.readUInt16BE(data.length - 2) !== 0xffd9
  )
    return false;
  let frame = false;
  for (let offset = 2; offset + 4 < data.length;) {
    if (data[offset++] !== 0xff) return false;
    while (data[offset] === 0xff) offset++;
    if (offset + 3 > data.length) return false;
    const mark = data[offset++]!;
    const size = data.readUInt16BE(offset);
    if (size < 2 || size > data.length - offset - 2) return false;
    if (mark >= 0xc0 && mark <= 0xc2) {
      if (
        size < 11 ||
        size !== 8 + 3 * data[offset + 7]! ||
        !photoSize(data.readUInt16BE(offset + 5), data.readUInt16BE(offset + 3))
      )
        return false;
      frame = true;
    }
    if (mark === 0xda)
      return (
        frame &&
        size >= 8 &&
        size === 6 + 2 * data[offset + 2]! &&
        offset + size < data.length - 2
      );
    offset += size;
  }
  return false;
}

// ISO base media boxes are bounded by their parent. Traverse only the fixed
// track hierarchy. A file type box alone can also belong to a still or audio.
function boxes(data: Buffer, include: (type: string, body: Buffer) => void) {
  let offset = 0;
  while (offset < data.length) {
    if (offset + 8 > data.length) return false;
    const type = data.toString("latin1", offset + 4, offset + 8);
    let size = data.readUInt32BE(offset);
    const header = size === 1 ? 16 : 8;
    if (offset + header > data.length) return false;
    if (size === 1) size = Number(data.readBigUInt64BE(offset + 8));
    else if (size === 0) size = data.length - offset;
    if (size < header || size > data.length - offset) return false;
    include(type, data.subarray(offset + header, offset + size));
    offset += size;
  }
  return true;
}

function sampleDescriptions(data: Buffer, animation: boolean) {
  if (data.length < 8) return false;
  const count = data.readUInt32BE(4);
  let entries = 0;
  let picture = false,
    avc = true;
  const valid = boxes(data.subarray(8), (type, sample) => {
    entries++;
    if (animation && type !== "avc1" && type !== "avc3") avc = false;
    // A VisualSampleEntry starts with the base sample entry, dimensions,
    // resolution, frame count, compressor name and depth before codec boxes.
    if (
      sample.length >= 78 &&
      sample.readUInt16BE(24) &&
      sample.readUInt16BE(26)
    )
      picture = true;
  });
  return valid && entries === count && picture && avc;
}

function videoInfo(info: Buffer, animation: boolean) {
  let header = false,
    table = false;
  const valid = boxes(info, (type, data) => {
    if (type === "vmhd" && data.length >= 12) header = true;
    if (type !== "stbl") return;
    let descriptions = false;
    const complete = boxes(data, (key, child) => {
      if (key === "stsd") descriptions = sampleDescriptions(child, animation);
    });
    table = complete && descriptions;
  });
  return valid && header && table;
}

function videoTrack(movie: Buffer, animation: boolean) {
  let tracks = 0;
  let video = false;
  return (
    boxes(movie, (type, track) => {
      if (type !== "trak") return;
      tracks++;
      let validTrack = false;
      const complete = boxes(track, (key, media) => {
        if (key !== "mdia") return;
        let image = false,
          samples = false;
        const valid = boxes(media, (name, data) => {
          if (name === "hdlr" && data.toString("latin1", 8, 12) === "vide")
            image = true;
          if (name === "minf") samples = videoInfo(data, animation);
        });
        if (valid && image && samples) validTrack = true;
      });
      if (complete && validTrack) video = true;
    }) &&
    video &&
    (!animation || tracks === 1)
  );
}

function mp4(bytes: Buffer, animation = false) {
  if (bytes.toString("latin1", 4, 8) !== "ftyp") return false;
  let brand = false,
    video = false,
    content = false,
    movies = 0;
  const valid = boxes(bytes, (type, data) => {
    if (type === "ftyp" && data.length >= 8) {
      for (let offset = 0; offset + 4 <= data.length; offset += 4) {
        if (
          offset !== 4 &&
          /^(?:isom|iso[2-9]|mp4[12]|avc1|M4V )$/.test(
            data.toString("latin1", offset, offset + 4),
          )
        ) {
          brand = true;
          break;
        }
      }
    }
    if (type === "moov") {
      movies++;
      if (videoTrack(data, animation)) video = true;
    }
    if (type === "mdat" && data.length) content = true;
  });
  return valid && brand && video && content && (!animation || movies === 1);
}

// Telegram animations use one AVC track, with no audio or alternate tracks.
export function silentAnimation(data: Buffer) {
  return mp4(data, true);
}

export function visualType(data: Buffer) {
  if (png(data)) return "image/png";
  if (jpeg(data)) return "image/jpeg";
  if (mp4(data)) return "video/mp4";
  return;
}
