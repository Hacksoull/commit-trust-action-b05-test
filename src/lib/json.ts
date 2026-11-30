export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export function asObject(value: JsonValue | undefined): Record<string, JsonValue> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, JsonValue>;
}

export function asArray(value: JsonValue | undefined): JsonValue[] | null {
  return Array.isArray(value) ? value : null;
}

export function asString(value: JsonValue | undefined): string | null {
  return typeof value === 'string' ? value : null;
}

export function asNumber(value: JsonValue | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function asBoolean(value: JsonValue | undefined): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

export function getPath(root: JsonValue | undefined, ...keys: Array<string | number>): JsonValue | undefined {
  let current: JsonValue | undefined = root;
  for (const key of keys) {
    if (typeof key === 'number') {
      const array = asArray(current);
      if (!array) return undefined;
      current = array[key];
    } else {
      const object = asObject(current);
      if (!object) return undefined;
      current = object[key];
    }
  }
  return current;
}

export function parseJson(text: string, description: string): JsonValue {
  try {
    return JSON.parse(text) as JsonValue;
  } catch (error) {
    throw new Error(`Failed to parse ${description} as JSON: ${(error as Error).message}`);
  }
}

export const FULL_SHA = /^[0-9a-f]{40}$/i;
export const FULL_SHA_OR_SHA256 = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

export function isFullSha(value: unknown): value is string {
  return typeof value === 'string' && FULL_SHA_OR_SHA256.test(value);
}

export function isZeroSha(value: string): boolean {
  return /^0+$/.test(value);
}
