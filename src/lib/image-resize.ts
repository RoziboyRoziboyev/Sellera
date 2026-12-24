const MAX_SIDE = 1600;
const KEEP_AS_IS_BYTES = 700 * 1024;

/**
 * Telefon rasmi 4–12 MB bo'ladi, server esa 3 MB qabul qiladi. Yuklashdan oldin brauzerda
 * kichraytiriladi: sahifa ham tez ochiladi. Brauzer o'qiy olmagan fayl o'zgarmay ketadi (server tekshiradi).
 */
export async function shrinkImage(file: File): Promise<File> {
  if (file.size <= KEEP_AS_IS_BYTES && /^image\/(jpeg|png|webp)$/.test(file.type)) {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#fff"; // shaffof PNG JPEG'da qora bo'lib qolmasin
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    return blob ? new File([blob], "rasm.jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}
