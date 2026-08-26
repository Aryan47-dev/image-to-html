const MAX_BYTES = 10 * 1024 * 1024;
const MAX_WIDTH = 1800;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read that image. Try a PNG or JPEG."));
    };
    img.src = url;
  });
}

function canvasToJpegBlob(canvas, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality);
  });
}

/**
 * Shrinks oversized screenshots so they fit Gemini's ~10MB inline cap.
 * Tall landing-page captures keep their aspect ratio; only width is capped.
 */
export async function compressImageIfNeeded(file, maxBytes = MAX_BYTES) {
  if (!file || file.size <= maxBytes) {
    return { file, compressed: false };
  }

  const img = await loadImage(file);
  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;
  if (width > MAX_WIDTH) {
    height = Math.round((height * MAX_WIDTH) / width);
    width = MAX_WIDTH;
  }

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Image is larger than 10MB and could not be compressed in this browser.");
  }

  let quality = 0.85;
  for (let attempt = 0; attempt < 6; attempt++) {
    canvas.width = width;
    canvas.height = height;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await canvasToJpegBlob(canvas, quality);
    if (blob && blob.size <= maxBytes) {
      const next = new File([blob], (file.name || "screenshot").replace(/\.[^.]+$/, "") + ".jpg", {
        type: "image/jpeg",
        lastModified: Date.now(),
      });
      return { file: next, compressed: true };
    }
    if (quality > 0.5) {
      quality -= 0.15;
    } else {
      width = Math.round(width * 0.8);
      height = Math.round(height * 0.8);
      quality = 0.7;
    }
  }

  throw new Error("Image is still too large after compression. Try a smaller crop or export as JPEG.");
}
