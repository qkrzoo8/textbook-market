// 휴대폰 사진은 보통 5MB를 넘으므로, 올리기 전에 긴 변 1600px JPEG 로 줄인다.
// 이미 작은 JPG·PNG·WebP 는 그대로 보낸다.
const MAX_SIDE = 1600;
const KEEP_BYTES = 1.5 * 1024 * 1024;
export const ACCEPT = "image/jpeg,image/png,image/webp";

export async function shrinkImage(file) {
  if (!file.type.startsWith("image/")) throw new Error("사진 파일만 올릴 수 있습니다.");
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("사진을 읽을 수 없습니다. JPG·PNG·WebP 파일인지 확인하세요.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= KEEP_BYTES && ACCEPT.split(",").includes(file.type)) return file;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return new Promise((ok, fail) =>
    canvas.toBlob((b) => (b ? ok(b) : fail(new Error("사진 변환에 실패했습니다."))), "image/jpeg", 0.85),
  );
}
