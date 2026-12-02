export const invertTsplBitmap = (bitmap, widthDots) => {
  const inverted = Buffer.from(bitmap)
  const fullBytes = Math.floor(widthDots / 8)
  for (let index = 0; index < fullBytes; index++) {
    inverted[index] ^= 0xff
  }
  const remainingDots = widthDots % 8
  if (remainingDots > 0) {
    const lastByteMask = (0xff << (8 - remainingDots)) & 0xff
    inverted[fullBytes] = (inverted[fullBytes] ^ lastByteMask) & lastByteMask
  }
  return inverted
}
