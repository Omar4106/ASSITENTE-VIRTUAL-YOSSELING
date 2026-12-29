// El peso del archivo original y el tamaño del contexto del modelo son límites distintos.
export async function readPdfText(file: File, maxChars: number, numberPages = false) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const pdf = await task.promise;
    let output = '';
    for (let i = 1; i <= pdf.numPages && output.length < maxChars; i++) {
      const page = await pdf.getPage(i);
      const text = await page.getTextContent();
      const line = text.items.map(item => 'str' in item ? item.str : '').join(' ').trim();
      if (line) output += (numberPages ? 'Página ' + i + ':\n' : '') + line + '\n';
      page.cleanup();
    }
    return output.slice(0, maxChars).trim();
  } finally {
    await task.destroy();
  }
}

export async function preparePhoto(file: File): Promise<Blob> {
  // Reservar espacio para base64 y JSON sin rebajar la calidad de originales pequeños.
  const budget = 3_000_000;
  if (file.size <= budget) return file;
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Imagen no compatible.');
    const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 4; attempt++) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale * 0.8 ** attempt));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale * 0.8 ** attempt));
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const photo = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.94 - attempt * 0.04));
      if (photo && photo.size <= budget) return photo;
    }
    throw new Error('No fue posible optimizar la imagen.');
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 1;
  }
}

export async function readSheetText(file: File, maxChars: number) {
  const xlsx = await import('xlsx');
  const book = xlsx.read(await file.arrayBuffer(), { sheetRows: 1500, dense: true, cellHTML: false });
  let text = '';
  for (const name of book.SheetNames) {
    text += 'Hoja ' + name + '\n' + xlsx.utils.sheet_to_csv(book.Sheets[name], { blankrows: false }) + '\n';
    if (text.length >= maxChars) break;
  }
  return text.slice(0, maxChars);
}
