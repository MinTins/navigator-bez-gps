/** Розпаковка gzip через стандартний DecompressionStream (браузер, Node 18+). */
export async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Розпаковує, лише якщо дані починаються із сигнатури gzip (1f 8b). */
export async function gunzipIfNeeded(bytes) {
  return bytes[0] === 0x1f && bytes[1] === 0x8b && typeof DecompressionStream !== 'undefined'
    ? gunzip(bytes)
    : bytes;
}
