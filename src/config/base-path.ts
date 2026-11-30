/**
 * Path เริ่มต้นของแอป (basePath ใน next.config.ts) — เข้าผ่าน https://task-report.sdplao.com/lty/
 *
 * Next.js เติม basePath ให้อัตโนมัติเฉพาะ <Link>, router.*, redirect()
 * แต่ไม่เติมให้ <Image>, <img>, <a href>, fetch(), window.location, manifest, service worker, Auth.js
 * — ทุกจุดเหล่านั้นเรียก withBasePath("/...") เพื่อไม่ให้หลุดไปรากโดเมน
 */
export const BASE_PATH = "/lty";

/**
 * เติม BASE_PATH หน้า path ภายในที่ขึ้นต้นด้วย "/"
 * - คืนค่าเดิมถ้าเป็น URL ภายนอก (http/https/data/blob) หรือมี BASE_PATH นำหน้าอยู่แล้ว
 *   (กันซ้ำกับ URL เก่าที่เก็บใน DB เช่น User.image = "/api/avatar/..." หรือ URL ที่มี "/lty/..." แล้ว)
 */
export function withBasePath(path: string): string {
  if (!BASE_PATH || !path.startsWith("/")) return path;
  if (path === BASE_PATH || path.startsWith(`${BASE_PATH}/`)) return path;
  return `${BASE_PATH}${path}`;
}
