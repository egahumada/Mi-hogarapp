import { parseReceiptText } from './receipt-parser.js';

const TESSERACT_CDN_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';

let tesseractLoadPromise = null;

function loadTesseractLibrary() {
  if (typeof globalThis.Tesseract !== 'undefined' && globalThis.Tesseract?.createWorker) {
    return Promise.resolve(globalThis.Tesseract);
  }
  if (tesseractLoadPromise) return tesseractLoadPromise;

  tesseractLoadPromise = new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('OCR visual disponible solo en navegador.'));
      return;
    }
    const script = document.createElement('script');
    script.src = TESSERACT_CDN_URL;
    script.async = true;
    script.onload = () => {
      if (globalThis.Tesseract?.createWorker) {
        resolve(globalThis.Tesseract);
      } else {
        reject(new Error('No se pudo inicializar el motor OCR Tesseract.js.'));
      }
    };
    script.onerror = () => {
      tesseractLoadPromise = null;
      reject(
        new Error(
          'No se pudo descargar el motor OCR gratuito (verifica tu conexión o pega el texto/ítems manualmente).'
        )
      );
    };
    document.head.appendChild(script);
  });

  return tesseractLoadPromise;
}

/**
 * Mejora contraste y escala de la imagen de boleta térmica en un canvas local
 * antes de enviarla al motor OCR gratuito Tesseract.js (sin subir la foto a terceros).
 */
export async function preprocessReceiptImage(file) {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    return file;
  }

  const bitmap = await createImageBitmap(file);
  try {
    const maxWidth = 1800;
    const minWidth = 900;
    let targetW = bitmap.width;
    let targetH = bitmap.height;

    if (targetW > maxWidth) {
      const ratio = maxWidth / targetW;
      targetW = maxWidth;
      targetH = Math.round(targetH * ratio);
    } else if (targetW < minWidth && targetW > 0) {
      const ratio = Math.min(2, minWidth / targetW);
      targetW = Math.round(targetW * ratio);
      targetH = Math.round(targetH * ratio);
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    // Escala de grises + estiramiento de contraste suave para papel térmico
    const imgData = ctx.getImageData(0, 0, targetW, targetH);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      // Boost contrast slightly around mid-tone
      const boosted = Math.max(0, Math.min(255, (lum - 128) * 1.35 + 132));
      d[i] = boosted;
      d[i + 1] = boosted;
      d[i + 2] = boosted;
    }
    ctx.putImageData(imgData, 0, 0);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return blob || file;
  } finally {
    bitmap.close?.();
  }
}

export async function runFreeReceiptOcr(file, { onProgress } = {}) {
  onProgress?.({ stage: 'Preparando imagen de boleta...', progress: 0.08 });
  const processedInput = await preprocessReceiptImage(file);

  onProgress?.({ stage: 'Cargando motor OCR gratuito (Tesseract.js)...', progress: 0.18 });
  const Tesseract = await loadTesseractLibrary();

  let worker;
  try {
    worker = await Tesseract.createWorker('spa', 1, {
      logger: (m) => {
        if (m.status === 'recognizing text') {
          onProgress?.({
            stage: `Leyendo productos y precios (${Math.round((m.progress || 0) * 100)}%)...`,
            progress: 0.25 + (m.progress || 0) * 0.72,
          });
        }
      },
    });
  } catch {
    // Fallback al idioma eng si spa no descarga
    worker = await Tesseract.createWorker('eng');
  }

  try {
    const result = await worker.recognize(processedInput);
    const rawText = result?.data?.text || '';
    onProgress?.({ stage: 'Analizando productos, precios y total...', progress: 0.98 });
    const parsed = parseReceiptText(rawText);
    return {
      ...parsed,
      ocrEngine: 'tesseract_js_free',
    };
  } finally {
    await worker?.terminate();
  }
}
