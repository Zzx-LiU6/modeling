import type { SortOption } from "../components/library";
import { formatDateTime } from "./date";

export const byName = new Intl.Collator("zh-CN-u-co-pinyin", { numeric: true });

export function timestampSort<T>(label: string, field: string, read: (row: T) => string, ascending = false): SortOption<T> {
  return {
    label,
    compare: (a, b) => (ascending ? 1 : -1) * (Date.parse(read(a)) - Date.parse(read(b))),
    date: row => `${field} · ${formatDateTime(read(row))}`,
  };
}

export function recordSorts<T extends { createdAt: string; updatedAt: string }>(): SortOption<T>[] {
  return [
    timestampSort("最近更新", "更新", row => row.updatedAt),
    timestampSort("创建时间 · 最新优先", "创建", row => row.createdAt),
    timestampSort("创建时间 · 最早优先", "创建", row => row.createdAt, true),
  ];
}
