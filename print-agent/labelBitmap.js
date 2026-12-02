export const invertTsplBitmap = (bitmap, widthDots) => {
  const inverted = Buffer.from(bitmap)
  if (!Number.isInteger(widthDots) || widthDots < 1) throw new RangeError('Invalid TSPL bitmap width')
  const rowBytes = Math.ceil(widthDots / 8)
  if (inverted.length % rowBytes !== 0) throw new Error('Invalid TSPL bitmap row length')
  const remainingDots = widthDots % 8
  const lastByteMask = remainingDots > 0 ? (0xff << (8 - remainingDots)) & 0xff : 0xff
  for (let rowStart = 0; rowStart < inverted.length; rowStart += rowBytes) {
    for (let byteOffset = 0; byteOffset < rowBytes; byteOffset++) {
      const index = rowStart + byteOffset
      if (index >= inverted.length) break
      const pixelMask = byteOffset === rowBytes - 1 ? lastByteMask : 0xff
      inverted[index] = (inverted[index] ^ pixelMask) | (0xff ^ pixelMask)
    }
  }
  return inverted
}
