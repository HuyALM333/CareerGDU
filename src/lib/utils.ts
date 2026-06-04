import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function normalizeWhitespace(str: string): string {
  if (typeof str !== 'string') return str
  return str.replace(/\s\s+/g, ' ').trim()
}

/**
 * Kiểm tra xem Application có dữ liệu CV hay không dựa trên các field thực tế.
 * Một Application có CV nếu có ít nhất một trong các field: cvUrl, cvBase64, cvOriginalName, cvName.
 * Đây là logic dùng chung cho mọi trang hiển thị danh sách Application.
 */
export function hasCV(app: {
  cvUrl?: string | null
  cvBase64?: string | null
  cvOriginalName?: string | null
  cvName?: string | null
}): boolean {
  return !!(app.cvUrl || app.cvBase64 || app.cvOriginalName || app.cvName)
}

