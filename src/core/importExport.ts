import type { AppData } from "../types/model";
import { SCHEMA_VERSION } from "./schema";
import { migrateToCurrent } from "./migrations";
import { assertCurrent } from "./validation";

export interface ValidationResult {
  data?: AppData;
  errors: string[];
  notice?: string;
}

export function validateAppData(input: unknown): ValidationResult {
  try {
    const data = migrateToCurrent(input);
    const version = (input as { schemaVersion: number }).schemaVersion;
    const notice = version !== SCHEMA_VERSION
      ? `旧版 v${version} 将转换为 v${SCHEMA_VERSION}。请保留原文件。`
      : undefined;
    return { data, errors: [], notice };
  } catch (error) {
    return { errors: [(error as Error).message] };
  }
}

export function exportAppData(data: AppData): string {
  assertCurrent(data);
  return JSON.stringify(data, null, 2);
}

export function downloadJSON(filename: string, content: string): void {
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}