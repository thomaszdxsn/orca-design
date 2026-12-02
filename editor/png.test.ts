import { deflateSync } from 'node:zlib'
import { assert, test } from 'orca/testing'
import {
  buildApngBytes,
  buildBadFilterIdatPng,
  buildCorruptIdatPng,
  buildCustomIhdrPng,
  buildIndexedPng,
  buildMultiFilterRgbPng,
  buildPngWithAncillaryChunk,
  buildSyntheticPng,
  buildTrailingIdatJunkPng,
  buildTruncatedIdatPng,
  buildZlibBombPng
} from '../scripts/synthetic-png'
import {
  crc32,
  createDocumentImageBudget,
  decodeStrictBase64,
  encodeBytesToBase64,
  encodePngBase64,
  encodePngBase64Async,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_PNG_BYTES,
  MAX_PNG_ANCILLARY_BYTES,
  MAX_PNG_ICCP_DECOMPRESSED_BYTES,
  pngDataUrl,
  PngError,
  validateEmbeddedPngBase64,
  validatePngBytes,
  verifyEmbeddedPngBase64Async,
  verifyPngBytesAsync
} from './png'

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length, false)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length), false)
  return out
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

test('validates real PNG structure, dimensions, CRC-32, and canonical base64 round-trip', () => {
  const png = buildSyntheticPng(48, 32, [37, 99, 235, 255])
  const { pngBase64, info } = encodePngBase64(png)
  assert.equal(info.width, 48)
  assert.equal(info.height, 32)
  assert.equal(info.byteLength, png.byteLength)
  assert.equal(info.colorType, 6)
  assert.equal(info.bitDepth, 8)
  assert.deepEqual(decodeStrictBase64(pngBase64, MAX_IMAGE_PNG_BYTES), png)

  const budget = createDocumentImageBudget()
  const checked = validateEmbeddedPngBase64(pngBase64, { width: 48, height: 32 }, budget, 'shot')
  assert.equal(checked.width, 48)
  assert.equal(checked.height, 32)
  assert.equal(budget.count, 1)
  assert.equal(budget.totalBytes, png.byteLength)
  assert.equal(pngDataUrl(pngBase64), `data:image/png;base64,${pngBase64}`)
})

test('rejects URLs, file paths, data URLs, SVG/HTML, JPEG, WebP, GIF, and non-canonical base64', () => {
  const valid = encodePngBase64(buildSyntheticPng(4, 4)).pngBase64
  const rejectedStrings = [
    '',
    'https://example.invalid/shot.png',
    'file:///tmp/shot.png',
    '/Users/demo/shot.png',
    './shot.png',
    `data:image/png;base64,${valid}`,
    'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    '<html><script>alert(1)</script></html>',
    `${valid.slice(0, 8)}\n${valid.slice(8)}`,
    valid.replace(/\+/g, '-').replace(/\//g, '_') + '!',
    'AA=A',
    '===='
  ]
  for (const bad of rejectedStrings) {
    assert.throws(
      () => validateEmbeddedPngBase64(bad, { width: 4, height: 4 }),
      (err: unknown) => err instanceof PngError && err.code === 'invalid_png_base64'
    )
  }

  // Non-zero trailing padding bits in base64 must be rejected
  assert.throws(
    () => decodeStrictBase64('AB==', 64),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_base64'
  )

  // JPEG, WebP, GIF, SVG, HTML encoded in valid base64 must fail PNG signature
  const nonPngSamples = [
    new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(70).fill(0)]), // JPEG
    new TextEncoder().encode('RIFF\x24\x00\x00\x00WEBPVP8 ' + '0'.repeat(60)), // WebP
    new TextEncoder().encode('GIF89a' + '0'.repeat(70)), // GIF
    new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>'), // SVG
    new TextEncoder().encode('<!doctype html><html><body><script>alert(1)</script></body></html>') // HTML
  ]
  for (const sample of nonPngSamples) {
    assert.throws(
      () => validatePngBytes(sample),
      (err: unknown) => err instanceof PngError && err.code === 'invalid_png_signature'
    )
  }
})

test('rejects truncated PNG, corrupted CRC, trailing polyglot bytes, invalid IHDR, invalid zlib, and dimension mismatch', () => {
  const valid = buildSyntheticPng(16, 12)

  // Truncated
  assert.throws(
    () => validatePngBytes(valid.slice(0, valid.length - 4)),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_structure'
  )

  // Corrupted byte (CRC mismatch)
  const flipped = new Uint8Array(valid)
  flipped[flipped.length - 16] ^= 0xff
  assert.throws(
    () => validatePngBytes(flipped),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_crc'
  )

  // Trailing HTML after IEND
  const polyglot = concatBytes([valid, new TextEncoder().encode('<script>alert(1)</script>')])
  assert.throws(
    () => validatePngBytes(polyglot),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_structure'
  )

  // Fake PNG header + valid IHDR + fake non-zlib IDAT with valid CRC + IEND
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = new Uint8Array(13)
  new DataView(ihdr.buffer).setUint32(0, 10, false)
  new DataView(ihdr.buffer).setUint32(4, 10, false)
  ihdr[8] = 8
  ihdr[9] = 6
  const fakeZlibPng = concatBytes([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', new Uint8Array([0x00, 0x00, 0xde, 0xad, 0xbe, 0xef, 0x00, 0x00])),
    makeChunk('IEND', new Uint8Array(0))
  ])
  assert.throws(
    () => validatePngBytes(fakeZlibPng),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_structure'
  )

  // Oversized dimension / pixel bomb in IHDR (4096 x 4096 = 16 MP > 8 MP)
  const bombIhdr = new Uint8Array(13)
  new DataView(bombIhdr.buffer).setUint32(0, MAX_IMAGE_DIMENSION, false)
  new DataView(bombIhdr.buffer).setUint32(4, MAX_IMAGE_DIMENSION, false)
  bombIhdr[8] = 8
  bombIhdr[9] = 6
  const bombPng = concatBytes([
    sig,
    makeChunk('IHDR', bombIhdr),
    makeChunk('IDAT', new Uint8Array(deflateSync(new Uint8Array([0, 0, 0, 0, 0])))),
    makeChunk('IEND', new Uint8Array(0))
  ])
  assert.ok(MAX_IMAGE_DIMENSION * MAX_IMAGE_DIMENSION > MAX_IMAGE_PIXELS)
  assert.throws(
    () => validatePngBytes(bombPng),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_dimensions'
  )

  // Declared width/height mismatch against actual IHDR
  const b64 = encodeBytesToBase64(valid)
  assert.throws(
    () => validateEmbeddedPngBase64(b64, { width: 32, height: 12 }),
    (err: unknown) => err instanceof PngError && err.code === 'png_dimensions_mismatch'
  )
})

test('rejects oversized single image and total image budget early', () => {
  const fakeHugeB64 = 'A'.repeat(Math.ceil((MAX_IMAGE_PNG_BYTES + 3) / 3) * 4)
  assert.throws(
    () => validateEmbeddedPngBase64(fakeHugeB64, { width: 10, height: 10 }),
    (err: unknown) => err instanceof PngError && err.code === 'image_too_large'
  )

  const png = buildSyntheticPng(8, 8)
  const b64 = encodePngBase64(png).pngBase64
  const tinyBudget = { count: 0, totalBytes: 0, maxImages: 2, maxTotalBytes: png.byteLength + 10 }
  validateEmbeddedPngBase64(b64, { width: 8, height: 8 }, tinyBudget)
  assert.throws(
    () => validateEmbeddedPngBase64(b64, { width: 8, height: 8 }, tinyBudget),
    (err: unknown) => err instanceof PngError && err.code === 'image_budget_exceeded'
  )
})

// Independently encoded 12x10 8-bit RGB (colorType=2) PNG vector using 3 IDAT chunks
// and all four non-zero RFC 2083 scanline filters (1=Sub, 2=Up, 3=Average, 4=Paeth).
const REFERENCE_RGB_MULTIFILTER_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAwAAAAKCAIAAAAPTiitAAAAFUlEQVR42mNkYGAQ1+TFj5gE2U0JImYp7gC+NJYIAAAAFklEQVQRCUX8iAWslhcXEgeTjC4yV6jkJhtJQ66jiQAAABZJREFUK3RHzCDOTeKoXMYOixXUcRMAL7Mja355fpYAAAAASUVORK5CYII='

function countPngChunks(bytes: Uint8Array, chunkType: string): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8
  let count = 0
  while (offset + 12 <= bytes.byteLength) {
    const length = view.getUint32(offset, false)
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7])
    if (type === chunkType) count += 1
    offset += 12 + length
  }
  return count
}

test('verifyPngBytesAsync validates fixed multi-filter RGB vector, 2880x1800 multi-IDAT RGB, and valid RGBA/indexed/filtered/iCCP PNGs', async () => {
  // 1. Independently encoded fixed 8-bit RGB PNG (colorType=2, 3 IDAT chunks, filters 1/2/3/4)
  const fixedRgb = decodeStrictBase64(REFERENCE_RGB_MULTIFILTER_PNG_BASE64)
  assert.equal(countPngChunks(fixedRgb, 'IDAT'), 3)
  const fixedInfo = await verifyPngBytesAsync(fixedRgb, { label: 'fixed-rgb-multifilter' })
  assert.equal(fixedInfo.width, 12)
  assert.equal(fixedInfo.height, 10)
  assert.equal(fixedInfo.bitDepth, 8)
  assert.equal(fixedInfo.colorType, 2)
  assert.equal(fixedInfo.expectedDecompressedBytes, 10 * (1 + 12 * 3))

  // 2. Large 2880x1800 8-bit RGB (colorType=2) multi-IDAT PNG exercising filters 1/2/3/4 across >15 MiB scanlines
  const largeRgb = buildMultiFilterRgbPng(2880, 1800, 4096)
  assert.ok(countPngChunks(largeRgb, 'IDAT') > 1, 'expected multiple IDAT chunks for streaming decode coverage')
  const largeInfo = await verifyPngBytesAsync(largeRgb, { label: 'large-rgb-multifilter' })
  assert.equal(largeInfo.width, 2880)
  assert.equal(largeInfo.height, 1800)
  assert.equal(largeInfo.bitDepth, 8)
  assert.equal(largeInfo.colorType, 2)
  assert.equal(largeInfo.expectedDecompressedBytes, 1800 * (1 + 2880 * 3))

  // Valid synthetic RGBA + round-trip async base64 verifier
  const rgba = buildSyntheticPng(40, 24, [63, 111, 106, 255])
  const encoded = await encodePngBase64Async(rgba)
  const checked = await verifyEmbeddedPngBase64Async(encoded.pngBase64, { width: 40, height: 24 })
  assert.equal(checked.width, 40)
  assert.equal(checked.height, 24)

  // Valid 8-bit indexed PNG with Sub filter (negative mod-256 deltas must NOT false-positive against PLTE size)
  const indexedFiltered = buildIndexedPng(16, 8, 4, 2, true)
  const indexedInfo = await verifyPngBytesAsync(indexedFiltered, { label: 'indexed-sub' })
  assert.equal(indexedInfo.colorType, 3)
  assert.equal(indexedInfo.plteEntries, 4)

  // Valid benign iCCP profile
  const iccpPayload = concatBytes([
    new TextEncoder().encode('sRGB'),
    new Uint8Array([0x00, 0x00]), // NUL + compression method 0
    new Uint8Array(deflateSync(new Uint8Array(256).fill(0x41)))
  ])
  const withIccp = buildPngWithAncillaryChunk('iCCP', iccpPayload, 12, 10)
  const iccpInfo = await verifyPngBytesAsync(withIccp, { label: 'valid-iccp' })
  assert.equal(iccpInfo.width, 12)
  assert.equal(iccpInfo.height, 10)
})

test('verifyPngBytesAsync rejects valid-container PNGs with corrupt, truncated, bad-filter, trailing-junk, bomb, or out-of-palette IDAT', async () => {
  // 1. Valid container + valid CRC + valid zlib header 0x78 0x9c, but corrupt DEFLATE body
  const corruptIdat = buildCorruptIdatPng(32, 24)
  // Confirm container-only check previously could not distinguish this, while async pixel check rejects it
  assert.equal(validatePngBytes(corruptIdat).width, 32)
  await assert.rejects(
    () => verifyPngBytesAsync(corruptIdat, { label: 'corrupt-idat' }),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_pixel_stream'
  )

  // 2. Valid container + valid CRC + valid zlib stream, but fewer scanline bytes than IHDR requires
  const truncatedIdat = buildTruncatedIdatPng(32, 24)
  await assert.rejects(
    () => verifyPngBytesAsync(truncatedIdat, { label: 'truncated-idat' }),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_pixel_stream'
  )

  // 3. Valid container + exact byte count, but invalid PNG filter byte (9 > 4)
  const badFilter = buildBadFilterIdatPng(8, 8)
  await assert.rejects(
    () => verifyPngBytesAsync(badFilter, { label: 'bad-filter' }),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_pixel_stream'
  )

  // 4. Valid zlib stream followed by trailing junk bytes inside IDAT (caught across Node/Bun/Chromium via Adler-32)
  const trailingJunk = buildTrailingIdatJunkPng(8, 8)
  await assert.rejects(
    () => verifyPngBytesAsync(trailingJunk, { label: 'trailing-junk' }),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_pixel_stream'
  )

  // 5. Zlib decompression bomb (tiny IDAT expanding past IHDR expectedDecompressedBytes)
  const bomb = buildZlibBombPng(4, 4, 256 * 1024)
  await assert.rejects(
    () => verifyPngBytesAsync(bomb, { label: 'zlib-bomb' }),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_pixel_stream'
  )

  // 6. Indexed PNG referencing palette index >= PLTE entry count
  const badPaletteIndex = buildIndexedPng(8, 8, 4, 7, false)
  await assert.rejects(
    () => verifyPngBytesAsync(badPaletteIndex, { label: 'bad-plte-index' }),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_pixel_stream'
  )
})

test('rejects APNG animations, compressed metadata zTXt/iTXt, interlaced/16-bit PNGs, oversized ancillary chunks, and corrupt/bomb iCCP', async () => {
  // APNG acTL
  const apng = buildApngBytes(8, 8)
  assert.throws(
    () => validatePngBytes(apng),
    (err: unknown) => err instanceof PngError && err.code === 'unsupported_png_animation'
  )

  // zTXt and iTXt compressed text metadata
  const ztxt = buildPngWithAncillaryChunk(
    'zTXt',
    concatBytes([new TextEncoder().encode('Comment'), new Uint8Array([0, 0]), new Uint8Array(deflateSync(new Uint8Array(16)))])
  )
  assert.throws(
    () => validatePngBytes(ztxt),
    (err: unknown) => err instanceof PngError && err.code === 'unsupported_png_chunk'
  )
  const itxt = buildPngWithAncillaryChunk('iTXt', new TextEncoder().encode('Comment\0\0\0\0\0hello'))
  assert.throws(
    () => validatePngBytes(itxt),
    (err: unknown) => err instanceof PngError && err.code === 'unsupported_png_chunk'
  )

  // Adam7 interlaced PNG (interlace = 1)
  const interlaced = buildCustomIhdrPng(8, 8, 8, 6, 1)
  assert.throws(
    () => validatePngBytes(interlaced),
    (err: unknown) => err instanceof PngError && err.code === 'unsupported_png_format'
  )

  // 16-bit RGBA PNG
  const bit16 = buildCustomIhdrPng(8, 8, 16, 6, 0)
  assert.throws(
    () => validatePngBytes(bit16),
    (err: unknown) => err instanceof PngError && err.code === 'unsupported_png_format'
  )

  // Oversized ancillary metadata (> MAX_PNG_ANCILLARY_BYTES)
  const oversizedText = buildPngWithAncillaryChunk('tEXt', new Uint8Array(MAX_PNG_ANCILLARY_BYTES + 16).fill(0x41))
  assert.throws(
    () => validatePngBytes(oversizedText),
    (err: unknown) => err instanceof PngError && err.code === 'image_metadata_too_large'
  )

  // Corrupt iCCP zlib payload
  const corruptIccp = buildPngWithAncillaryChunk(
    'iCCP',
    concatBytes([
      new TextEncoder().encode('sRGB'),
      new Uint8Array([0x00, 0x00]),
      new Uint8Array([0x78, 0x9c, 0xff, 0xff, 0xde, 0xad, 0xbe, 0xef])
    ])
  )
  await assert.rejects(
    () => verifyPngBytesAsync(corruptIccp),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_pixel_stream'
  )

  // iCCP decompression bomb (> MAX_PNG_ICCP_DECOMPRESSED_BYTES)
  const bombIccp = buildPngWithAncillaryChunk(
    'iCCP',
    concatBytes([
      new TextEncoder().encode('sRGB'),
      new Uint8Array([0x00, 0x00]),
      new Uint8Array(deflateSync(new Uint8Array(MAX_PNG_ICCP_DECOMPRESSED_BYTES + 4096)))
    ])
  )
  await assert.rejects(
    () => verifyPngBytesAsync(bombIccp),
    (err: unknown) => err instanceof PngError && err.code === 'invalid_png_pixel_stream'
  )
})
