/**
 * Pure offline ISO/IEC 18004 QR Code generator (Versions 1–14, Byte mode, ECC L / M).
 * Zero external dependencies — outputs a boolean module matrix ready for Canvas 2D rendering.
 */

export type QrEccLevel = 'L' | 'M'

export type QrMatrix = {
  readonly version: number
  readonly ecc: QrEccLevel
  readonly size: number
  /** Row-major boolean matrix of length `size * size` (`true` = dark module). */
  readonly modules: readonly boolean[]
  readonly quietZone: number
}

type EcBlockSpec = readonly [ecPerBlock: number, g1Blocks: number, g1Data: number, g2Blocks: number, g2Data: number]

// Alignment pattern center coordinates for Versions 1–14 (ISO/IEC 18004 Table E.1).
const ALIGN_RAW = '||6,18|6,22|6,26|6,30|6,34|6,22,38|6,24,42|6,26,46|6,28,50|6,30,54|6,32,58|6,34,62|6,26,46,66'
const ALIGNMENT_COORDS: readonly (readonly number[])[] = ALIGN_RAW.split('|').map(
  s => (s ? s.split(',').map(Number) : []),
)

// Reed-Solomon block layouts for Versions 1–14 (ISO/IEC 18004 Table 9): ec,g1B,g1D,g2B,g2D.
const parseSpecs = (raw: string): readonly (EcBlockSpec | undefined)[] => [
  undefined,
  ...raw.split('|').map(row => row.split(',').map(Number) as unknown as EcBlockSpec),
]
const EC_SPECS: Readonly<Record<QrEccLevel, readonly (EcBlockSpec | undefined)[]>> = {
  L: parseSpecs(
    '7,1,19,0,0|10,1,34,0,0|15,1,55,0,0|20,1,80,0,0|26,1,108,0,0|18,2,68,0,0|20,2,78,0,0|24,2,97,0,0|30,2,116,0,0|18,2,68,2,69|20,4,81,0,0|24,2,92,2,93|26,4,107,0,0|30,3,115,1,116',
  ),
  M: parseSpecs(
    '10,1,16,0,0|16,1,28,0,0|26,1,44,0,0|18,2,32,0,0|24,2,43,0,0|16,4,27,0,0|18,4,31,0,0|22,2,38,2,39|22,3,36,2,37|26,4,43,1,44|30,1,50,4,51|22,6,36,2,37|22,8,37,1,38|24,4,40,5,41',
  ),
}

const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
for (let i = 0, x = 1; i < 255; i += 1) {
  GF_EXP[i] = x
  GF_EXP[i + 255] = x
  GF_LOG[x] = i
  x = (x << 1) ^ (x & 0x80 ? 0x11d : 0)
}

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!
}

function reedSolomonCompute(data: readonly number[], ecCount: number): number[] {
  let poly = [1]
  for (let i = 0; i < ecCount; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0)
    const root = GF_EXP[i]!
    for (let j = 0; j < poly.length; j += 1) {
      next[j]! ^= poly[j]!
      next[j + 1]! ^= gfMul(poly[j]!, root)
    }
    poly = next
  }
  const rem = new Array<number>(ecCount).fill(0)
  for (const byte of data) {
    const factor = byte ^ rem.shift()!
    rem.push(0)
    if (factor !== 0) {
      for (let i = 0; i < ecCount; i += 1) rem[i]! ^= gfMul(poly[i + 1]!, factor)
    }
  }
  return rem
}

function selectVersionAndEcc(byteLen: number, preferredEcc?: QrEccLevel) {
  for (const ecc of preferredEcc ? [preferredEcc] : (['M', 'L'] as const)) {
    const table = EC_SPECS[ecc]
    for (let version = 1; version <= 14; version += 1) {
      const spec = table[version]!
      const totalDataBytes = spec[1] * spec[2] + spec[3] * spec[4]
      const neededBytes = Math.ceil((4 + (version < 10 ? 8 : 16) + byteLen * 8) / 8)
      if (neededBytes <= totalDataBytes) return { version, ecc, spec }
    }
  }
  throw new Error(`QR payload exceeds Version 14 capacity (${byteLen} bytes).`)
}

function encodeCodewords(bytes: Uint8Array, version: number, spec: EcBlockSpec): number[] {
  const [ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] = spec
  const totalData = g1Blocks * g1Data + g2Blocks * g2Data
  const bits: number[] = []
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1)
  }

  pushBits(0b0100, 4)
  pushBits(bytes.length, version < 10 ? 8 : 16)
  for (const b of bytes) pushBits(b, 8)
  pushBits(0, Math.min(4, totalData * 8 - bits.length))
  while (bits.length % 8 !== 0) bits.push(0)

  const dataBytes: number[] = []
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0
    for (let b = 0; b < 8; b += 1) byte = (byte << 1) | bits[i + b]!
    dataBytes.push(byte)
  }
  for (let pad = 0; dataBytes.length < totalData; pad += 1) dataBytes.push(pad % 2 === 0 ? 0xec : 0x11)

  const blocks: { data: number[]; ec: number[] }[] = []
  let offset = 0
  for (const [count, len] of [[g1Blocks, g1Data], [g2Blocks, g2Data]] as const) {
    for (let b = 0; b < count; b += 1) {
      const slice = dataBytes.slice(offset, offset + len)
      offset += len
      blocks.push({ data: slice, ec: reedSolomonCompute(slice, ecPerBlock) })
    }
  }

  const out: number[] = []
  for (let i = 0; i < Math.max(g1Data, g2Data); i += 1) {
    for (const block of blocks) if (i < block.data.length) out.push(block.data[i]!)
  }
  for (let i = 0; i < ecPerBlock; i += 1) for (const block of blocks) out.push(block.ec[i]!)
  return out
}

function drawFunctionPatterns(version: number, size: number): { modules: boolean[]; isFunc: boolean[] } {
  const modules = new Array<boolean>(size * size).fill(false)
  const isFunc = new Array<boolean>(size * size).fill(false)
  const setFunc = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return
    modules[y * size + x] = dark
    isFunc[y * size + x] = true
  }

  for (const [ox, oy] of [[0, 0], [size - 7, 0], [0, size - 7]] as const) {
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) {
        const dist = Math.max(Math.abs(dx - 3), Math.abs(dy - 3))
        setFunc(ox + dx, oy + dy, dist !== 2 && dist !== 4)
      }
    }
  }

  for (let i = 8; i < size - 8; i += 1) {
    setFunc(i, 6, i % 2 === 0)
    setFunc(6, i, i % 2 === 0)
  }

  const coords = ALIGNMENT_COORDS[version]!
  for (const cy of coords) {
    for (const cx of coords) {
      if ((cx <= 8 && cy <= 8) || (cx >= size - 9 && cy <= 8) || (cx <= 8 && cy >= size - 9)) continue
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) setFunc(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
      }
    }
  }

  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunc(8, i, false)
      setFunc(i, 8, false)
    }
  }
  for (let i = 0; i < 8; i += 1) {
    setFunc(size - 1 - i, 8, false)
    setFunc(8, size - 1 - i, false)
  }
  setFunc(8, size - 8, true)

  if (version >= 7) {
    let rem = version
    for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
    const bits = (version << 12) | rem
    for (let i = 0; i < 18; i += 1) {
      const dark = ((bits >>> i) & 1) === 1
      const a = size - 11 + (i % 3)
      const b = Math.floor(i / 3)
      setFunc(a, b, dark)
      setFunc(b, a, dark)
    }
  }

  return { modules, isFunc }
}

function writeFormatInfo(modules: boolean[], size: number, ecc: QrEccLevel, mask: number): void {
  const data = ((ecc === 'L' ? 1 : 0) << 3) | mask
  let rem = data
  for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  const bits = ((data << 10) | rem) ^ 0x5412

  const set = (x: number, y: number, bitIndex: number) => {
    modules[y * size + x] = ((bits >>> bitIndex) & 1) === 1
  }
  for (let i = 0; i <= 5; i += 1) set(8, i, i)
  set(8, 7, 6)
  set(8, 8, 7)
  set(7, 8, 8)
  for (let i = 9; i < 15; i += 1) set(14 - i, 8, i)
  for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, i)
  for (let i = 8; i < 15; i += 1) set(8, size - 15 + i, i)
  modules[(size - 8) * size + 8] = true
}

const MASK_FNS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  x => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

function scoreMask(modules: readonly boolean[], size: number): number {
  let penalty = 0
  let darkCount = 0
  const scoreRun = (read: (i: number) => boolean) => {
    let runColor = false
    let runLen = 0
    for (let i = 0; i < size; i += 1) {
      const v = read(i)
      if (i === 0 || v !== runColor) {
        if (runLen >= 5) penalty += 3 + (runLen - 5)
        runColor = v
        runLen = 1
      } else {
        runLen += 1
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5)
  }

  for (let y = 0; y < size; y += 1) {
    scoreRun(x => {
      const v = modules[y * size + x]!
      if (v) darkCount += 1
      return v
    })
  }
  for (let x = 0; x < size; x += 1) scoreRun(y => modules[y * size + x]!)

  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const c = modules[y * size + x]!
      if (
        c === modules[y * size + x + 1]
        && c === modules[(y + 1) * size + x]
        && c === modules[(y + 1) * size + x + 1]
      ) {
        penalty += 3
      }
    }
  }

  return penalty + Math.floor(Math.abs((darkCount * 20) / (size * size) - 10)) * 10
}

/** Generate a standards-compliant QR Code module matrix for any UTF-8 text/URL (up to Version 14). */
export function generateQrCode(
  text: string,
  options?: { readonly ecc?: QrEccLevel; readonly quietZone?: number },
): QrMatrix {
  const bytes = new TextEncoder().encode(text)
  const { version, ecc, spec } = selectVersionAndEcc(bytes.length, options?.ecc)
  const size = version * 4 + 17
  const codewords = encodeCodewords(bytes, version, spec)
  const { modules: base, isFunc } = drawFunctionPatterns(version, size)

  let bitIndex = 0
  let upward = true
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let step = 0; step < size; step += 1) {
      const y = upward ? size - 1 - step : step
      for (let colOffset = 0; colOffset < 2; colOffset += 1) {
        const x = right - colOffset
        if (isFunc[y * size + x]) continue
        const cwIdx = bitIndex >>> 3
        base[y * size + x] = cwIdx < codewords.length
          ? ((codewords[cwIdx]! >>> (7 - (bitIndex & 7))) & 1) === 1
          : false
        bitIndex += 1
      }
    }
    upward = !upward
  }

  let bestModules = base
  let bestScore = Number.POSITIVE_INFINITY
  for (let mask = 0; mask < 8; mask += 1) {
    const maskFn = MASK_FNS[mask]!
    const candidate = base.slice()
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (!isFunc[y * size + x] && maskFn(x, y)) candidate[y * size + x] = !candidate[y * size + x]
      }
    }
    writeFormatInfo(candidate, size, ecc, mask)
    const score = scoreMask(candidate, size)
    if (score < bestScore) {
      bestScore = score
      bestModules = candidate
    }
  }

  return {
    version,
    ecc,
    size,
    modules: bestModules,
    quietZone: Math.max(2, Math.min(4, Math.round(options?.quietZone ?? 2))),
  }
}
