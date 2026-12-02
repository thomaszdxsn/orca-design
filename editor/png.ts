// Pure, zero-dependency static PNG structural & bounded pixel-stream validator + canonical base64 codec.
// Shared identically between isolated browser frame (Electron/Chromium) and CLI (Bun/Node).
// Uses platform-native DecompressionStream('deflate') to verify complete IDAT (and optional iCCP)
// compressed streams with bounded streaming memory (no full-bitmap allocation, no hand-rolled DEFLATE).

export const MAX_IMAGE_PNG_BYTES = 1 * 1024 * 1024 // 1 MiB raw PNG per image
export const MAX_IMAGE_PNG_BASE64_CHARS = Math.ceil(MAX_IMAGE_PNG_BYTES / 3) * 4 // 1,398,104 chars
export const MAX_IMAGE_DIMENSION = 4096 // max width or height in pixels
export const MAX_IMAGE_PIXELS = 8_388_608 // 8 MP (covers 4K UHD 3840x2160 and 2x Retina 2880x1800)
export const MAX_IMAGE_DECOMPRESSED_BYTES = 34 * 1024 * 1024 // 34 MiB (covers 8 MP 8-bit RGBA + filter bytes)
export const MAX_PNG_ANCILLARY_BYTES = 16 * 1024 // 16 KiB total ancillary metadata chunks per PNG
export const MAX_PNG_ICCP_DECOMPRESSED_BYTES = 32 * 1024 // 32 KiB max decompressed ICC profile
export const MAX_DOCUMENT_IMAGES = 16
export const MAX_DOCUMENT_IMAGE_PNG_BYTES = 3 * 1024 * 1024 // 3 MiB total raw PNG bytes per .odesign
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024 // 5 MiB total UTF-8 bytes per .odesign
export const MAX_CANDIDATE_IMAGE_PNG_BYTES = 2 * 1024 * 1024 // 2 MiB total raw PNG bytes per candidate
export const MAX_CANDIDATE_BYTES = 3 * 1024 * 1024 // 3 MiB total UTF-8 bytes per candidate

const MIN_PNG_BYTES = 57 // 8 sig + 25 IHDR + 12 IDAT header/crc + 12 IEND (IDAT payload >= 6 checked below)
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const IEND_CRC = 0xae426082
const STREAM_WRITE_SLICE_BYTES = 16 * 1024
const MOD_ADLER = 65521
const ADLER_NMAX = 5552

const APNG_CHUNK_TYPES = new Set(['acTL', 'fcTL', 'fdAT'])
const FORBIDDEN_COMPRESSED_TEXT_CHUNKS = new Set(['zTXt', 'iTXt'])
const ALLOWED_ANCILLARY_CHUNKS = new Set([
  'sRGB',
  'gAMA',
  'cHRM',
  'pHYs',
  'bKGD',
  'tRNS',
  'sBIT',
  'iCCP',
  'tEXt',
  'tIME'
])

export class PngError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'PngError'
    this.code = code
  }
}

export type ByteRange = { start: number; end: number }

export type ValidatedPngInfo = {
  width: number
  height: number
  byteLength: number
  bitDepth: number
  colorType: number
  scanlineBytes: number
  expectedDecompressedBytes: number
  plteEntries: number
  crc32: string
}

type StructuralPngResult = ValidatedPngInfo & {
  idatRanges: ByteRange[]
  totalIdatBytes: number
  iccpZlibRange?: ByteRange
}

export type ImageBudget = {
  count: number
  totalBytes: number
  maxImages: number
  maxTotalBytes: number
}

export function createDocumentImageBudget(): ImageBudget {
  return {
    count: 0,
    totalBytes: 0,
    maxImages: MAX_DOCUMENT_IMAGES,
    maxTotalBytes: MAX_DOCUMENT_IMAGE_PNG_BYTES
  }
}

export function createCandidateImageBudget(): ImageBudget {
  return {
    count: 0,
    totalBytes: 0,
    maxImages: MAX_DOCUMENT_IMAGES,
    maxTotalBytes: MAX_CANDIDATE_IMAGE_PNG_BYTES
  }
}

// --- IEEE 802.3 CRC-32 (RFC 2083 §5.5) ---

const CRC32_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  CRC32_TABLE[i] = c >>> 0
}

export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0xffffffff
  for (let i = start; i < end; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function crc32Hex(bytes: Uint8Array): string {
  return crc32(bytes).toString(16).padStart(8, '0')
}

// --- Strict Canonical RFC 4648 Base64 ---

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const BASE64_DECODE = new Int16Array(128).fill(-1)
for (let i = 0; i < BASE64_ALPHABET.length; i++) {
  BASE64_DECODE[BASE64_ALPHABET.charCodeAt(i)] = i
}

export function estimateBase64DecodedBytes(value: string): number {
  const len = value.length
  if (len === 0 || (len & 3) !== 0) return -1
  let padding = 0
  if (value.charCodeAt(len - 1) === 0x3d) {
    padding = 1
    if (value.charCodeAt(len - 2) === 0x3d) {
      padding = 2
    }
  }
  return (len >>> 2) * 3 - padding
}

/**
 * Decodes strict canonical RFC 4648 base64 (no whitespace, no URL/data-URL prefix,
 * no URL-safe alphabet, no non-zero padding bits) with early size rejection before allocation.
 */
export function decodeStrictBase64(
  value: unknown,
  maxDecodedBytes: number,
  label = 'pngBase64'
): Uint8Array {
  if (typeof value !== 'string' || value.length === 0) {
    throw new PngError('invalid_png_base64', `${label} must be a non-empty base64 string`)
  }
  if (
    value.startsWith('data:') ||
    value.startsWith('http:') ||
    value.startsWith('https:') ||
    value.startsWith('file:') ||
    value.startsWith('/') ||
    value.startsWith('./') ||
    value.startsWith('../') ||
    value.startsWith('<')
  ) {
    throw new PngError(
      'invalid_png_base64',
      `${label} must be raw PNG base64 (URLs, paths, data URLs, and markup are forbidden)`
    )
  }
  const len = value.length
  if ((len & 3) !== 0) {
    throw new PngError('invalid_png_base64', `${label} length must be a multiple of 4`)
  }
  const maxChars = Math.ceil(maxDecodedBytes / 3) * 4
  if (len > maxChars) {
    throw new PngError('image_too_large', `${label} exceeds maximum ${maxDecodedBytes} raw PNG bytes`)
  }
  const decodedLen = estimateBase64DecodedBytes(value)
  if (decodedLen <= 0 || decodedLen > maxDecodedBytes) {
    throw new PngError('image_too_large', `${label} exceeds maximum ${maxDecodedBytes} raw PNG bytes`)
  }

  const out = new Uint8Array(decodedLen)
  const fullQuadsEnd = len - 4
  let outPos = 0

  for (let i = 0; i < fullQuadsEnd; i += 4) {
    const c0 = value.charCodeAt(i)
    const c1 = value.charCodeAt(i + 1)
    const c2 = value.charCodeAt(i + 2)
    const c3 = value.charCodeAt(i + 3)
    if (c0 >= 128 || c1 >= 128 || c2 >= 128 || c3 >= 128) {
      throw new PngError('invalid_png_base64', `${label} contains non-base64 characters`)
    }
    const v0 = BASE64_DECODE[c0]
    const v1 = BASE64_DECODE[c1]
    const v2 = BASE64_DECODE[c2]
    const v3 = BASE64_DECODE[c3]
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw new PngError('invalid_png_base64', `${label} contains invalid base64 characters`)
    }
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3
    out[outPos++] = (triple >>> 16) & 0xff
    out[outPos++] = (triple >>> 8) & 0xff
    out[outPos++] = triple & 0xff
  }

  const c0 = value.charCodeAt(fullQuadsEnd)
  const c1 = value.charCodeAt(fullQuadsEnd + 1)
  const c2 = value.charCodeAt(fullQuadsEnd + 2)
  const c3 = value.charCodeAt(fullQuadsEnd + 3)
  if (c0 >= 128 || c1 >= 128 || c2 >= 128 || c3 >= 128) {
    throw new PngError('invalid_png_base64', `${label} contains non-base64 characters`)
  }
  const v0 = BASE64_DECODE[c0]
  const v1 = BASE64_DECODE[c1]
  if (v0 < 0 || v1 < 0) {
    throw new PngError('invalid_png_base64', `${label} contains invalid base64 characters`)
  }
  const pad2 = c2 === 0x3d
  const pad3 = c3 === 0x3d
  if (pad2 && !pad3) {
    throw new PngError('invalid_png_base64', `${label} has invalid base64 padding`)
  }
  if (pad2 && pad3) {
    if ((v1 & 0x0f) !== 0) {
      throw new PngError('invalid_png_base64', `${label} has non-canonical base64 padding bits`)
    }
    out[outPos++] = (v0 << 2) | (v1 >>> 4)
  } else if (pad3) {
    const v2 = BASE64_DECODE[c2]
    if (v2 < 0) {
      throw new PngError('invalid_png_base64', `${label} contains invalid base64 characters`)
    }
    if ((v2 & 0x03) !== 0) {
      throw new PngError('invalid_png_base64', `${label} has non-canonical base64 padding bits`)
    }
    out[outPos++] = (v0 << 2) | (v1 >>> 4)
    out[outPos++] = ((v1 & 0x0f) << 4) | (v2 >>> 2)
  } else {
    const v2 = BASE64_DECODE[c2]
    const v3 = BASE64_DECODE[c3]
    if (v2 < 0 || v3 < 0) {
      throw new PngError('invalid_png_base64', `${label} contains invalid base64 characters`)
    }
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3
    out[outPos++] = (triple >>> 16) & 0xff
    out[outPos++] = (triple >>> 8) & 0xff
    out[outPos++] = triple & 0xff
  }

  return out
}

export function encodeBytesToBase64(bytes: Uint8Array): string {
  const len = bytes.length
  const chunks: string[] = []
  const chunkSize = 0x6000
  for (let offset = 0; offset < len; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, len)
    let out = ''
    let i = offset
    for (; i + 2 < end; i += 3) {
      const triple = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
      out +=
        BASE64_ALPHABET[(triple >>> 18) & 0x3f] +
        BASE64_ALPHABET[(triple >>> 12) & 0x3f] +
        BASE64_ALPHABET[(triple >>> 6) & 0x3f] +
        BASE64_ALPHABET[triple & 0x3f]
    }
    const rem = end - i
    if (rem === 1) {
      const b0 = bytes[i]
      out += BASE64_ALPHABET[b0 >>> 2] + BASE64_ALPHABET[(b0 & 0x03) << 4] + '=='
    } else if (rem === 2) {
      const b0 = bytes[i]
      const b1 = bytes[i + 1]
      out +=
        BASE64_ALPHABET[b0 >>> 2] +
        BASE64_ALPHABET[((b0 & 0x03) << 4) | (b1 >>> 4)] +
        BASE64_ALPHABET[(b1 & 0x0f) << 2] +
        '='
    }
    chunks.push(out)
  }
  return chunks.join('')
}

// --- Static PNG Container Validation (RFC 2083, restricted to non-interlaced <=8-bit static PNGs) ---

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  )
}

function isAsciiLetter(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)
}

function samplesPerPixelForColorType(colorType: number): number {
  switch (colorType) {
    case 0: // Grayscale
      return 1
    case 2: // Truecolor RGB
      return 3
    case 3: // Indexed-color
      return 1
    case 4: // Grayscale + Alpha
      return 2
    case 6: // Truecolor RGBA
      return 4
    default:
      return 0
  }
}

function isSupportedStaticColorAndBitDepth(colorType: number, bitDepth: number): boolean {
  // Restrict to common static screenshot formats (<= 8-bit):
  // Grayscale 1/2/4/8, Indexed 1/2/4/8, RGB 8, Grayscale+Alpha 8, RGBA 8.
  // Rejects 16-bit HDR PNGs to keep decompressed scanline budget strictly <= 34 MiB at 8 MP.
  switch (colorType) {
    case 0:
      return bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8
    case 2:
      return bitDepth === 8
    case 3:
      return bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8
    case 4:
      return bitDepth === 8
    case 6:
      return bitDepth === 8
    default:
      return false
  }
}

function validateZlibHeaderBytes(cmf: number, flg: number, label: string): void {
  const cm = cmf & 0x0f
  const cinfo = cmf >>> 4
  const fdict = (flg & 0x20) !== 0
  if (cm !== 8 || cinfo > 7 || fdict || ((cmf << 8) | flg) % 31 !== 0) {
    throw new PngError('invalid_png_structure', `${label} does not contain a valid PNG zlib stream header`)
  }
}

function inspectPngStructure(
  bytes: Uint8Array,
  options?: { maxBytes?: number; label?: string }
): StructuralPngResult {
  const maxBytes = options?.maxBytes ?? MAX_IMAGE_PNG_BYTES
  const label = options?.label ?? 'png'

  if (bytes.byteLength > maxBytes) {
    throw new PngError('image_too_large', `${label} exceeds maximum ${maxBytes} bytes`)
  }
  if (bytes.byteLength < PNG_SIGNATURE.length) {
    throw new PngError('invalid_png_structure', `${label} is truncated or too small to be a valid PNG`)
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      throw new PngError('invalid_png_signature', `${label} is not a valid PNG (signature mismatch)`)
    }
  }
  if (bytes.byteLength < MIN_PNG_BYTES) {
    throw new PngError('invalid_png_structure', `${label} is truncated or too small to be a valid PNG`)
  }

  let offset = 8
  let chunkIndex = 0
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = -1
  let scanlineBytes = 0
  let expectedDecompressedBytes = 0
  let plteEntries = 0
  let sawIhdr = false
  let sawPlte = false
  let sawIdat = false
  let idatFinished = false
  let sawIend = false
  let sawIccp = false
  let totalIdatBytes = 0
  let totalAncillaryBytes = 0
  let zlibFirstByte = -1
  let zlibSecondByte = -1
  const idatRanges: ByteRange[] = []
  let iccpZlibRange: ByteRange | undefined

  while (offset < bytes.byteLength) {
    if (sawIend) {
      throw new PngError('invalid_png_structure', `${label} has unexpected trailing bytes after IEND`)
    }
    if (offset + 12 > bytes.byteLength) {
      throw new PngError('invalid_png_structure', `${label} has truncated chunk header`)
    }
    const chunkLen = readUint32BE(bytes, offset)
    if (chunkLen > 0x7fffffff || offset + 12 + chunkLen > bytes.byteLength) {
      throw new PngError('invalid_png_structure', `${label} has truncated or out-of-bounds chunk payload`)
    }
    const t0 = bytes[offset + 4]
    const t1 = bytes[offset + 5]
    const t2 = bytes[offset + 6]
    const t3 = bytes[offset + 7]
    if (!isAsciiLetter(t0) || !isAsciiLetter(t1) || !isAsciiLetter(t2) || !isAsciiLetter(t3)) {
      throw new PngError('invalid_png_structure', `${label} contains invalid PNG chunk type`)
    }
    const chunkType = String.fromCharCode(t0, t1, t2, t3)
    const dataStart = offset + 8
    const dataEnd = dataStart + chunkLen
    const expectedCrc = readUint32BE(bytes, dataEnd)
    const actualCrc = crc32(bytes, offset + 4, dataEnd)
    if (actualCrc !== expectedCrc) {
      throw new PngError('invalid_png_crc', `${label} chunk ${chunkType} failed CRC-32 verification`)
    }

    if (chunkIndex === 0) {
      if (chunkType !== 'IHDR') {
        throw new PngError('invalid_png_structure', `${label} first chunk must be IHDR`)
      }
      if (chunkLen !== 13) {
        throw new PngError('invalid_png_structure', `${label} IHDR chunk must be exactly 13 bytes`)
      }
      width = readUint32BE(bytes, dataStart)
      height = readUint32BE(bytes, dataStart + 4)
      bitDepth = bytes[dataStart + 8]
      colorType = bytes[dataStart + 9]
      const compression = bytes[dataStart + 10]
      const filter = bytes[dataStart + 11]
      const interlace = bytes[dataStart + 12]

      if (width < 1 || height < 1 || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
        throw new PngError(
          'invalid_png_dimensions',
          `${label} dimensions ${width}x${height} must be within 1..${MAX_IMAGE_DIMENSION}`
        )
      }
      if (width * height > MAX_IMAGE_PIXELS) {
        throw new PngError(
          'invalid_png_dimensions',
          `${label} pixel count ${width * height} exceeds maximum ${MAX_IMAGE_PIXELS}`
        )
      }
      if (compression !== 0 || filter !== 0) {
        throw new PngError('invalid_png_structure', `${label} has unsupported IHDR compression/filter`)
      }
      if (interlace !== 0) {
        throw new PngError(
          'unsupported_png_format',
          `${label} interlaced (Adam7) PNG is not supported; use a standard static non-interlaced PNG screenshot`
        )
      }
      if (!isSupportedStaticColorAndBitDepth(colorType, bitDepth)) {
        throw new PngError(
          'unsupported_png_format',
          `${label} has unsupported static PNG colorType=${colorType} bitDepth=${bitDepth} (supported: <=8-bit static PNG)`
        )
      }
      const samples = samplesPerPixelForColorType(colorType)
      scanlineBytes = 1 + Math.ceil((width * samples * bitDepth) / 8)
      expectedDecompressedBytes = height * scanlineBytes
      if (expectedDecompressedBytes > MAX_IMAGE_DECOMPRESSED_BYTES) {
        throw new PngError(
          'invalid_png_dimensions',
          `${label} decompressed scanline size ${expectedDecompressedBytes} exceeds maximum ${MAX_IMAGE_DECOMPRESSED_BYTES}`
        )
      }
      sawIhdr = true
    } else if (chunkType === 'IHDR') {
      throw new PngError('invalid_png_structure', `${label} contains duplicate IHDR chunk`)
    } else if (chunkType === 'PLTE') {
      if (sawPlte) {
        throw new PngError('invalid_png_structure', `${label} contains duplicate PLTE chunk`)
      }
      if (sawIdat) {
        throw new PngError('invalid_png_structure', `${label} PLTE chunk cannot appear after IDAT`)
      }
      if (colorType === 0 || colorType === 4) {
        throw new PngError('invalid_png_structure', `${label} grayscale PNG cannot contain PLTE`)
      }
      if (chunkLen === 0 || chunkLen > 768 || chunkLen % 3 !== 0) {
        throw new PngError('invalid_png_structure', `${label} PLTE chunk length is invalid`)
      }
      plteEntries = chunkLen / 3
      sawPlte = true
    } else if (chunkType === 'IDAT') {
      if (idatFinished) {
        throw new PngError('invalid_png_structure', `${label} IDAT chunks must be consecutive`)
      }
      sawIdat = true
      if (chunkLen > 0) {
        for (let i = 0; i < chunkLen && (zlibFirstByte < 0 || zlibSecondByte < 0); i++) {
          if (zlibFirstByte < 0) zlibFirstByte = bytes[dataStart + i]
          else zlibSecondByte = bytes[dataStart + i]
        }
        idatRanges.push({ start: dataStart, end: dataEnd })
        totalIdatBytes += chunkLen
      }
    } else if (chunkType === 'IEND') {
      if (sawIdat) idatFinished = true
      if (chunkLen !== 0 || expectedCrc !== IEND_CRC) {
        throw new PngError('invalid_png_structure', `${label} IEND chunk is malformed`)
      }
      sawIend = true
    } else {
      if (sawIdat) {
        idatFinished = true
      }
      if (APNG_CHUNK_TYPES.has(chunkType)) {
        throw new PngError(
          'unsupported_png_animation',
          `${label} animated PNG (${chunkType}) is not supported; only static PNG screenshots are allowed`
        )
      }
      if (FORBIDDEN_COMPRESSED_TEXT_CHUNKS.has(chunkType)) {
        throw new PngError(
          'unsupported_png_chunk',
          `${label} compressed text metadata chunk (${chunkType}) is not allowed`
        )
      }
      const isCritical = (t0 & 0x20) === 0
      if (isCritical || !ALLOWED_ANCILLARY_CHUNKS.has(chunkType)) {
        throw new PngError('unsupported_png_chunk', `${label} contains unsupported PNG chunk ${chunkType}`)
      }
      totalAncillaryBytes += chunkLen
      if (totalAncillaryBytes > MAX_PNG_ANCILLARY_BYTES) {
        throw new PngError(
          'image_metadata_too_large',
          `${label} ancillary metadata chunks exceed maximum ${MAX_PNG_ANCILLARY_BYTES} bytes`
        )
      }
      if (chunkType === 'iCCP') {
        if (sawIccp) {
          throw new PngError('invalid_png_structure', `${label} contains duplicate iCCP chunk`)
        }
        if (sawIdat || sawPlte) {
          throw new PngError('invalid_png_structure', `${label} iCCP chunk must appear before PLTE/IDAT`)
        }
        // RFC 2083 §11.3.3.3: profile name (1..79 bytes) + 0x00 + compressionMethod (0) + zlib profile
        let nul = -1
        const nameSearchEnd = Math.min(dataEnd, dataStart + 80)
        for (let i = dataStart; i < nameSearchEnd; i++) {
          if (bytes[i] === 0) {
            nul = i
            break
          }
        }
        if (nul <= dataStart || nul + 2 >= dataEnd) {
          throw new PngError('invalid_png_structure', `${label} iCCP chunk header is malformed`)
        }
        if (bytes[nul + 1] !== 0) {
          throw new PngError('invalid_png_structure', `${label} iCCP compression method must be 0`)
        }
        const zStart = nul + 2
        if (dataEnd - zStart < 6) {
          throw new PngError('invalid_png_structure', `${label} iCCP compressed profile is truncated`)
        }
        validateZlibHeaderBytes(bytes[zStart], bytes[zStart + 1], `${label} iCCP`)
        iccpZlibRange = { start: zStart, end: dataEnd }
        sawIccp = true
      }
    }

    offset = dataEnd + 4
    chunkIndex++
  }

  if (!sawIhdr || !sawIdat || !sawIend) {
    throw new PngError('invalid_png_structure', `${label} is missing required IHDR/IDAT/IEND chunks`)
  }
  if (colorType === 3 && !sawPlte) {
    throw new PngError('invalid_png_structure', `${label} indexed-color PNG requires PLTE chunk`)
  }
  if (totalIdatBytes < 6 || zlibFirstByte < 0 || zlibSecondByte < 0) {
    throw new PngError('invalid_png_structure', `${label} IDAT zlib payload is empty or truncated`)
  }
  validateZlibHeaderBytes(zlibFirstByte, zlibSecondByte, `${label} IDAT`)

  return {
    width,
    height,
    byteLength: bytes.byteLength,
    bitDepth,
    colorType,
    scanlineBytes,
    expectedDecompressedBytes,
    plteEntries,
    crc32: crc32Hex(bytes),
    idatRanges,
    totalIdatBytes,
    ...(iccpZlibRange ? { iccpZlibRange } : {})
  }
}

export function validatePngBytes(
  bytes: Uint8Array,
  options?: { maxBytes?: number; label?: string }
): ValidatedPngInfo {
  const info = inspectPngStructure(bytes, options)
  return {
    width: info.width,
    height: info.height,
    byteLength: info.byteLength,
    bitDepth: info.bitDepth,
    colorType: info.colorType,
    scanlineBytes: info.scanlineBytes,
    expectedDecompressedBytes: info.expectedDecompressedBytes,
    plteEntries: info.plteEntries,
    crc32: info.crc32
  }
}

// --- Bounded Streaming Zlib / Pixel-Stream Verification (DecompressionStream('deflate')) ---

function readLastFourBytesAcrossRanges(bytes: Uint8Array, ranges: readonly ByteRange[]): number {
  const tail = new Uint8Array(4)
  let needed = 4
  for (let r = ranges.length - 1; r >= 0 && needed > 0; r--) {
    const range = ranges[r]
    const len = range.end - range.start
    const take = Math.min(needed, len)
    const srcStart = range.end - take
    const dstStart = needed - take
    for (let i = 0; i < take; i++) {
      tail[dstStart + i] = bytes[srcStart + i]
    }
    needed -= take
  }
  return readUint32BE(tail, 0)
}

function updateAdler32(state: { s1: number; s2: number }, chunk: Uint8Array): void {
  let { s1, s2 } = state
  let i = 0
  const len = chunk.byteLength
  while (i < len) {
    const blockEnd = Math.min(i + ADLER_NMAX, len)
    for (; i < blockEnd; i++) {
      s1 += chunk[i]
      s2 += s1
    }
    s1 %= MOD_ADLER
    s2 %= MOD_ADLER
  }
  state.s1 = s1
  state.s2 = s2
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

async function verifyBoundedZlibStream(
  bytes: Uint8Array,
  ranges: readonly ByteRange[],
  maxDecompressedBytes: number,
  label: string,
  onChunk?: (chunk: Uint8Array) => void
): Promise<number> {
  if (typeof DecompressionStream !== 'function') {
    throw new PngError(
      'png_verifier_unavailable',
      `${label} cannot be verified: platform DecompressionStream is unavailable`
    )
  }

  const expectedAdler = readLastFourBytesAcrossRanges(bytes, ranges)
  const ds = new DecompressionStream('deflate')
  const writer = ds.writable.getWriter()
  const reader = ds.readable.getReader()
  const adler = { s1: 1, s2: 0 }
  let totalOut = 0
  let aborted = false

  const writePromise = (async () => {
    try {
      for (const range of ranges) {
        for (let off = range.start; off < range.end; off += STREAM_WRITE_SLICE_BYTES) {
          if (aborted) return
          const end = Math.min(off + STREAM_WRITE_SLICE_BYTES, range.end)
          await writer.write(bytes.slice(off, end))
        }
      }
      if (!aborted) {
        await writer.close()
      }
    } catch (error) {
      if (!aborted) throw error
    }
  })()

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (totalOut + value.byteLength > maxDecompressedBytes) {
        aborted = true
        await reader.cancel().catch(() => {})
        throw new PngError(
          'invalid_png_pixel_stream',
          `${label} decompressed payload exceeds maximum ${maxDecompressedBytes} bytes`
        )
      }
      updateAdler32(adler, value)
      onChunk?.(value)
      totalOut += value.byteLength
    }
    await writePromise
  } catch (error) {
    aborted = true
    await reader.cancel().catch(() => {})
    await writer.abort().catch(() => {})
    await writePromise.catch(() => {})
    if (error instanceof PngError) throw error
    throw new PngError(
      'invalid_png_pixel_stream',
      `${label} compressed stream is corrupt or truncated`
    )
  }

  const computedAdler = ((adler.s2 << 16) | adler.s1) >>> 0
  if (computedAdler !== expectedAdler) {
    throw new PngError(
      'invalid_png_pixel_stream',
      `${label} compressed stream failed Adler-32 / end-of-stream verification`
    )
  }
  return totalOut
}

/**
 * Full static PNG verification: structural + container rules + bounded streaming
 * platform-native zlib decompression verifying exact IHDR scanline byte count,
 * valid PNG filter byte (0..4) on every row, palette index bounds (for indexed PNG),
 * Adler-32 end-of-stream integrity, and bounded optional iCCP profile decompression.
 */
export async function verifyPngBytesAsync(
  bytes: Uint8Array,
  options?: { maxBytes?: number; label?: string }
): Promise<ValidatedPngInfo> {
  const label = options?.label ?? 'png'
  const info = inspectPngStructure(bytes, options)

  if (info.iccpZlibRange) {
    const iccpOut = await verifyBoundedZlibStream(
      bytes,
      [info.iccpZlibRange],
      MAX_PNG_ICCP_DECOMPRESSED_BYTES,
      `${label} iCCP`
    )
    if (iccpOut === 0) {
      throw new PngError('invalid_png_structure', `${label} iCCP decompressed profile is empty`)
    }
  }

  const { scanlineBytes, expectedDecompressedBytes, colorType, bitDepth, plteEntries } = info
  const checkIndexed8 = colorType === 3 && bitDepth === 8 && plteEntries < 256
  const rowPayloadBytes = scanlineBytes - 1
  // For 8-bit indexed PNG with <256 palette entries, unfilter one row at a time (<= 8 KiB total)
  // so Sub/Up/Average/Paeth deltas never false-positive against PLTE size.
  let prevRow = checkIndexed8 ? new Uint8Array(rowPayloadBytes) : null
  let currRow = checkIndexed8 ? new Uint8Array(rowPayloadBytes) : null
  let rowFilter = 0
  let posInRow = 0

  const actualOut = await verifyBoundedZlibStream(
    bytes,
    info.idatRanges,
    expectedDecompressedBytes,
    `${label} IDAT`,
    (chunk) => {
      let i = 0
      const len = chunk.byteLength
      while (i < len) {
        if (posInRow === 0) {
          const filterByte = chunk[i]
          if (filterByte > 4) {
            throw new PngError(
              'invalid_png_pixel_stream',
              `${label} has invalid PNG scanline filter type ${filterByte}`
            )
          }
          rowFilter = filterByte
          i++
          posInRow = 1
          if (posInRow === scanlineBytes) {
            posInRow = 0
            continue
          }
        }
        const remainingInRow = scanlineBytes - posInRow
        const step = Math.min(remainingInRow, len - i)
        if (checkIndexed8 && prevRow && currRow) {
          for (let k = 0; k < step; k++) {
            const x = posInRow - 1 + k
            const filtered = chunk[i + k]
            const left = x > 0 ? currRow[x - 1] : 0
            const up = prevRow[x]
            const upLeft = x > 0 ? prevRow[x - 1] : 0
            let raw: number
            if (rowFilter === 0) {
              raw = filtered
            } else if (rowFilter === 1) {
              raw = (filtered + left) & 0xff
            } else if (rowFilter === 2) {
              raw = (filtered + up) & 0xff
            } else if (rowFilter === 3) {
              raw = (filtered + ((left + up) >>> 1)) & 0xff
            } else {
              raw = (filtered + paethPredictor(left, up, upLeft)) & 0xff
            }
            if (raw >= plteEntries) {
              throw new PngError(
                'invalid_png_pixel_stream',
                `${label} indexed pixel references palette entry ${raw} outside PLTE (${plteEntries})`
              )
            }
            currRow[x] = raw
          }
        }
        i += step
        posInRow += step
        if (posInRow === scanlineBytes) {
          posInRow = 0
          if (prevRow && currRow) {
            const swap = prevRow
            prevRow = currRow
            currRow = swap
          }
        }
      }
    }
  )

  if (actualOut !== expectedDecompressedBytes) {
    throw new PngError(
      'invalid_png_pixel_stream',
      `${label} decompressed scanline length ${actualOut} does not match expected IHDR length ${expectedDecompressedBytes}`
    )
  }

  return {
    width: info.width,
    height: info.height,
    byteLength: info.byteLength,
    bitDepth: info.bitDepth,
    colorType: info.colorType,
    scanlineBytes: info.scanlineBytes,
    expectedDecompressedBytes: info.expectedDecompressedBytes,
    plteEntries: info.plteEntries,
    crc32: info.crc32
  }
}

export function encodePngBase64(bytes: Uint8Array, options?: { maxBytes?: number; label?: string }): {
  pngBase64: string
  info: ValidatedPngInfo
} {
  const info = validatePngBytes(bytes, options)
  return { pngBase64: encodeBytesToBase64(bytes), info }
}

export async function encodePngBase64Async(
  bytes: Uint8Array,
  options?: { maxBytes?: number; label?: string }
): Promise<{ pngBase64: string; info: ValidatedPngInfo }> {
  const info = await verifyPngBytesAsync(bytes, options)
  return { pngBase64: encodeBytesToBase64(bytes), info }
}

export function validateEmbeddedPngBase64(
  pngBase64: unknown,
  expected: { width: number; height: number },
  budget?: ImageBudget,
  label = 'image'
): ValidatedPngInfo {
  if (budget && budget.count + 1 > budget.maxImages) {
    throw new PngError(
      'image_count_exceeded',
      `${label} exceeds maximum ${budget.maxImages} embedded images`
    )
  }
  if (typeof pngBase64 !== 'string') {
    throw new PngError('invalid_png_base64', `${label}.pngBase64 must be a base64 string`)
  }
  const estimatedBytes = estimateBase64DecodedBytes(pngBase64)
  if (estimatedBytes > MAX_IMAGE_PNG_BYTES) {
    throw new PngError(
      'image_too_large',
      `${label}.pngBase64 exceeds maximum ${MAX_IMAGE_PNG_BYTES} raw PNG bytes`
    )
  }
  if (budget && estimatedBytes > 0 && budget.totalBytes + estimatedBytes > budget.maxTotalBytes) {
    throw new PngError(
      'image_budget_exceeded',
      `${label} exceeds total embedded PNG budget (${budget.maxTotalBytes} bytes)`
    )
  }

  const bytes = decodeStrictBase64(pngBase64, MAX_IMAGE_PNG_BYTES, `${label}.pngBase64`)
  if (budget && budget.totalBytes + bytes.byteLength > budget.maxTotalBytes) {
    throw new PngError(
      'image_budget_exceeded',
      `${label} exceeds total embedded PNG budget (${budget.maxTotalBytes} bytes)`
    )
  }
  const info = validatePngBytes(bytes, { maxBytes: MAX_IMAGE_PNG_BYTES, label })
  if (info.width !== expected.width || info.height !== expected.height) {
    throw new PngError(
      'png_dimensions_mismatch',
      `${label} declared dimensions ${expected.width}x${expected.height} do not match actual PNG ${info.width}x${info.height}`
    )
  }
  if (budget) {
    budget.count++
    budget.totalBytes += info.byteLength
  }
  return info
}

export async function verifyEmbeddedPngBase64Async(
  pngBase64: unknown,
  expected: { width: number; height: number },
  budget?: ImageBudget,
  label = 'image'
): Promise<ValidatedPngInfo> {
  if (budget && budget.count + 1 > budget.maxImages) {
    throw new PngError(
      'image_count_exceeded',
      `${label} exceeds maximum ${budget.maxImages} embedded images`
    )
  }
  if (typeof pngBase64 !== 'string') {
    throw new PngError('invalid_png_base64', `${label}.pngBase64 must be a base64 string`)
  }
  const estimatedBytes = estimateBase64DecodedBytes(pngBase64)
  if (estimatedBytes > MAX_IMAGE_PNG_BYTES) {
    throw new PngError(
      'image_too_large',
      `${label}.pngBase64 exceeds maximum ${MAX_IMAGE_PNG_BYTES} raw PNG bytes`
    )
  }
  if (budget && estimatedBytes > 0 && budget.totalBytes + estimatedBytes > budget.maxTotalBytes) {
    throw new PngError(
      'image_budget_exceeded',
      `${label} exceeds total embedded PNG budget (${budget.maxTotalBytes} bytes)`
    )
  }
  const bytes = decodeStrictBase64(pngBase64, MAX_IMAGE_PNG_BYTES, `${label}.pngBase64`)
  if (budget && budget.totalBytes + bytes.byteLength > budget.maxTotalBytes) {
    throw new PngError(
      'image_budget_exceeded',
      `${label} exceeds total embedded PNG budget (${budget.maxTotalBytes} bytes)`
    )
  }
  const info = await verifyPngBytesAsync(bytes, { maxBytes: MAX_IMAGE_PNG_BYTES, label })
  if (info.width !== expected.width || info.height !== expected.height) {
    throw new PngError(
      'png_dimensions_mismatch',
      `${label} declared dimensions ${expected.width}x${expected.height} do not match actual PNG ${info.width}x${info.height}`
    )
  }
  if (budget) {
    budget.count++
    budget.totalBytes += info.byteLength
  }
  return info
}

/**
 * Builds a fixed PNG data URL strictly from an already-validated canonical base64 payload.
 */
export function pngDataUrl(pngBase64: string): string {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(pngBase64) || (pngBase64.length & 3) !== 0) {
    throw new PngError('invalid_png_base64', 'Cannot render non-canonical PNG base64')
  }
  return `data:image/png;base64,${pngBase64}`
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
}

export function utf8ByteLength(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) {
      bytes += 1
    } else if (code < 0x800) {
      bytes += 2
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        i++
      } else {
        bytes += 3
      }
    } else {
      bytes += 3
    }
  }
  return bytes
}
