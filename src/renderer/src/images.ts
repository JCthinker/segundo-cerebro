import { fitSize } from '@shared/paste'

/** Solo las imágenes de lo que se pega o se arrastra. */
export function imageFiles(list: FileList | null | undefined): File[] {
  return Array.from(list ?? []).filter((f) => f.type.startsWith('image/'))
}

/** Reduce la imagen si es muy grande y la devuelve como «data:image/webp;base64,…». */
export async function toDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const { width, height } = fitSize(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return canvas.toDataURL('image/webp', 0.85)
}
