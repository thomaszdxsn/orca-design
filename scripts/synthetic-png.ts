// Synthetic PNG generator for unit tests and isolated browser checks (never bundled into editor runtime).
import { deflateSync } from 'node:zlib'
import { crc32 } from '../editor/png'

export function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length, false)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length), false)
  return out
}

export function concatPngBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function makeIhdr(width: number, height: number, bitDepth = 8, colorType = 6, interlace = 0): Uint8Array {
  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, width, false)
  ihdrView.setUint32(4, height, false)
  ihdr[8] = bitDepth
  ihdr[9] = colorType
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = interlace
  return ihdr
}

export function buildSyntheticPng(
  width: number,
  height: number,
  rgba: [number, number, number, number] = [63, 111, 106, 255]
): Uint8Array {
  const ihdr = makeIhdr(width, height, 8, 6, 0)

  const rowLen = 1 + width * 4
  const raw = new Uint8Array(rowLen * height)
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowLen
    raw[rowStart] = 0 // filter none
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4
      raw[px] = rgba[0]
      raw[px + 1] = rgba[1]
      raw[px + 2] = rgba[2]
      raw[px + 3] = rgba[3]
    }
  }
  const idatData = new Uint8Array(deflateSync(raw))
  return concatPngBytes([
    PNG_SIG,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idatData),
    makePngChunk('IEND', new Uint8Array(0))
  ])
}

/**
 * Valid PNG container (valid signature, IHDR, zlib header 0x78 0x9c, chunk CRCs, IEND),
 * but corrupted DEFLATE bitstream inside IDAT.
 */
export function buildCorruptIdatPng(width = 32, height = 24): Uint8Array {
  const ihdr = makeIhdr(width, height, 8, 6, 0)
  const badZlib = new Uint8Array([0x78, 0x9c, 0xff, 0xff, 0xde, 0xad, 0xbe, 0xef, 0x12, 0x34, 0x56, 0x78])
  return concatPngBytes([
    PNG_SIG,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', badZlib),
    makePngChunk('IEND', new Uint8Array(0))
  ])
}

/**
 * Valid PNG container and valid zlib stream, but decompressed scanlines are truncated
 * (fewer rows than declared in IHDR).
 */
export function buildTruncatedIdatPng(width = 32, height = 24): Uint8Array {
  const ihdr = makeIhdr(width, height, 8, 6, 0)
  const oneRow = new Uint8Array(1 + width * 4)
  const shortZlib = new Uint8Array(deflateSync(oneRow))
  return concatPngBytes([
    PNG_SIG,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', shortZlib),
    makePngChunk('IEND', new Uint8Array(0))
  ])
}

/**
 * Valid PNG container and exact IHDR byte count, but invalid PNG filter type (9 > 4).
 */
export function buildBadFilterIdatPng(width = 8, height = 8): Uint8Array {
  const ihdr = makeIhdr(width, height, 8, 6, 0)
  const raw = new Uint8Array((1 + width * 4) * height)
  raw[0] = 9 // illegal PNG filter byte
  return concatPngBytes([
    PNG_SIG,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', new Uint8Array(deflateSync(raw))),
    makePngChunk('IEND', new Uint8Array(0))
  ])
}

/**
 * Valid PNG container with valid zlib stream followed by extra junk bytes inside IDAT.
 */
export function buildTrailingIdatJunkPng(width = 8, height = 8): Uint8Array {
  const ihdr = makeIhdr(width, height, 8, 6, 0)
  const raw = new Uint8Array((1 + width * 4) * height)
  const validZlib = new Uint8Array(deflateSync(raw))
  const withTrailing = concatPngBytes([validZlib, new Uint8Array([0xde, 0xad, 0xbe, 0xef])])
  return concatPngBytes([
    PNG_SIG,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', withTrailing),
    makePngChunk('IEND', new Uint8Array(0))
  ])
}

/**
 * Valid PNG container whose tiny compressed IDAT expands far beyond IHDR scanline length.
 */
export function buildZlibBombPng(width = 4, height = 4, expandedBytes = 256 * 1024): Uint8Array {
  const ihdr = makeIhdr(width, height, 8, 6, 0)
  const bomb = new Uint8Array(deflateSync(new Uint8Array(expandedBytes)))
  return concatPngBytes([
    PNG_SIG,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', bomb),
    makePngChunk('IEND', new Uint8Array(0))
  ])
}

/**
 * Valid static frame plus an APNG acTL chunk (animated PNG).
 */
export function buildApngBytes(width = 8, height = 8): Uint8Array {
  const ihdr = makeIhdr(width, height, 8, 6, 0)
  const actl = new Uint8Array([0, 0, 0, 2, 0, 0, 0, 0]) // num_frames=2, num_plays=0
  const raw = new Uint8Array((1 + width * 4) * height)
  return concatPngBytes([
    PNG_SIG,
    makePngChunk('IHDR', ihdr),
    makePngChunk('acTL', actl),
    makePngChunk('IDAT', new Uint8Array(deflateSync(raw))),
    makePngChunk('IEND', new Uint8Array(0))
  ])
}

/**
 * Builds a synthetic PNG with a custom ancillary chunk placed before IDAT.
 */
export function buildPngWithAncillaryChunk(
  chunkType: string,
  chunkData: Uint8Array,
  width = 8,
  height = 8
): Uint8Array {
  const ihdr = makeIhdr(width, height, 8, 6, 0)
  const raw = new Uint8Array((1 + width * 4) * height)
  return concatPngBytes([
    PNG_SIG,
    makePngChunk('IHDR', ihdr),
    makePngChunk(chunkType, chunkData),
    makePngChunk('IDAT', new Uint8Array(deflateSync(raw))),
    makePngChunk('IEND', new Uint8Array(0))
  ])
}

/**
 * Builds an 8-bit indexed-color PNG (colorType 3) with optional Sub filter (1) or None (0).
 */
export function buildIndexedPng(
  width: number,
  height: number,
  paletteCount: number,
  pixelIndex: number,
  useSubFilter = false
): Uint8Array {
  const ihdr = makeIhdr(width, height, 8, 3, 0)
  const plte = new Uint8Array(paletteCount * 3)
  for (let i = 0; i < paletteCount; i++) {
    plte[i * 3] = (i * 40) & 0xff
    plte[i * 3 + 1] = 100
    plte[i * 3 + 2] = 150
  }
  const rowLen = 1 + width
  const raw = new Uint8Array(rowLen * height)
  for (let y = 0; y < height; y++) {
    const start = y * rowLen
    raw[start] = useSubFilter ? 1 : 0
    for (let x = 0; x < width; x++) {
      if (useSubFilter) {
        // Alternate indices 0 and pixelIndex to exercise negative mod-256 Sub deltas (e.g. 255)
        const curr = x % 2 === 0 ? pixelIndex : 0
        const left = x === 0 ? 0 : (x - 1) % 2 === 0 ? pixelIndex : 0
        raw[start + 1 + x] = (curr - left) & 0xff
      } else {
        raw[start + 1 + x] = pixelIndex
      }
    }
  }
  return concatPngBytes([
    PNG_SIG,
    makePngChunk('IHDR', ihdr),
    makePngChunk('PLTE', plte),
    makePngChunk('IDAT', new Uint8Array(deflateSync(raw))),
    makePngChunk('IEND', new Uint8Array(0))
  ])
}

export function buildCustomIhdrPng(
  width: number,
  height: number,
  bitDepth: number,
  colorType: number,
  interlace: number
): Uint8Array {
  const ihdr = makeIhdr(width, height, bitDepth, colorType, interlace)
  const samples = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : 4
  const rowBytes = 1 + Math.ceil((width * samples * bitDepth) / 8)
  const raw = new Uint8Array(rowBytes * height)
  return concatPngBytes([
    PNG_SIG,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', new Uint8Array(deflateSync(raw))),
    makePngChunk('IEND', new Uint8Array(0))
  ])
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

/**
 * Builds an 8-bit RGB (colorType 2) PNG exercising all four non-zero PNG scanline filters
 * (1=Sub, 2=Up, 3=Average, 4=Paeth) across multiple IDAT chunks for streaming decode coverage.
 */
export function buildMultiFilterRgbPng(width: number, height: number, idatChunkSize = 4096): Uint8Array {
  const ihdr = makeIhdr(width, height, 8, 2, 0)
  const bpp = 3
  const stride = width * bpp
  const rowLen = 1 + stride
  const raw = new Uint8Array(rowLen * height)
  let prevRow = new Uint8Array(stride)
  let currRow = new Uint8Array(stride)

  for (let y = 0; y < height; y++) {
    const ftype = (y % 4) + 1 // 1=Sub, 2=Up, 3=Average, 4=Paeth
    const band = (y >> 4) & 0xff
    for (let x = 0; x < width; x++) {
      const px = x * bpp
      currRow[px] = (x + band) & 0xff
      currRow[px + 1] = ((x >> 1) + (y & 0x3f)) & 0xff
      currRow[px + 2] = (band ^ (x & 0x1f)) & 0xff
    }
    const rowStart = y * rowLen
    raw[rowStart] = ftype
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? currRow[i - bpp] : 0
      const b = prevRow[i]
      const c = i >= bpp ? prevRow[i - bpp] : 0
      const pred =
        ftype === 1
          ? a
          : ftype === 2
            ? b
            : ftype === 3
              ? (a + b) >> 1
              : paethPredictor(a, b, c)
      raw[rowStart + 1 + i] = (currRow[i] - pred) & 0xff
    }
    const swap = prevRow
    prevRow = currRow
    currRow = swap
  }

  const compressed = new Uint8Array(deflateSync(raw))
  const idats: Uint8Array[] = []
  for (let offset = 0; offset < compressed.length; offset += idatChunkSize) {
    idats.push(makePngChunk('IDAT', compressed.subarray(offset, Math.min(offset + idatChunkSize, compressed.length))))
  }
  return concatPngBytes([
    PNG_SIG,
    makePngChunk('IHDR', ihdr),
    ...idats,
    makePngChunk('IEND', new Uint8Array(0))
  ])
}
