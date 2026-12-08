/** Raw JSON writer: lossless, exactly what ChatGPT returned (pretty-printed). */
export const renderRaw = (raw: unknown): string => JSON.stringify(raw, null, 2) + '\n'
