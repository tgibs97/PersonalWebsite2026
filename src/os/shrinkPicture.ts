/**
 * Re-draws a picture smaller (at most `maxEdge` px on its longest side) as a JPEG before it is sent. That keeps
 * uploads quick, and drawing it afresh drops everything hidden in the original file, like where a photo was taken.
 */
export async function shrinkPicture(file: File, maxEdge: number): Promise<Blob> {
  if (file.size > 40 * 1024 * 1024) throw new Error('That file is too big.')
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot resize pictures.')
  ctx.fillStyle = '#fff' // JPEG has no see-through, so a transparent PNG gets a white background
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  if (!blob) throw new Error('That file could not be read as a picture.')
  return blob
}
