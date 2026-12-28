export const rowIdPattern = /^[A-Za-z0-9_-]{1,64}$/;
export const isRowId = (value: unknown): value is string => typeof value === 'string' && rowIdPattern.test(value);
