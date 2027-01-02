/* The strikes of one of Europe's days as TCM Verification keeps and sends them (server/tcmArchive/verifyEurope.js writes them).

   HEAD numbers of 32 bits: VERSION, how many strikes, how many they were picked from, the hours of the day nobody listened, and whether the day is
   settled (1). Then, deflated, every strike's time (32 bits: ms from the start of the day), latitude and longitude (16 bits each, in `steps` to a
   degree from `from`). In the order they came. Used by the page and the server, so it imports nothing by '@/'. */
export const VERSION = 1, HEAD = 5;
export const LAT = { from: 33, steps: 1000 }, LON = { from: -46, steps: 500 };
export const degrees = (v, { from, steps }) => from + v / steps;
export const number = (v, { from, steps }) => Math.round((v - from) * steps);

/** What the file begins with: { n, of, gap, settled }, or null when it is not one of these. */
export function headOf(bytes) {
  if (bytes.byteLength < HEAD * 4) return null;
  const h = new Uint32Array(Uint8Array.from(bytes.subarray(0, HEAD * 4)).buffer);
  return h[0] === VERSION ? { n: h[1], of: h[2], gap: h[3], settled: !!h[4] } : null;
}
/** Its strikes, from the rest of it once inflated (an ArrayBuffer): { t, la, lo }, as they are stored. */
export const columns = (buffer, n) => ({ t: new Uint32Array(buffer, 0, n), la: new Uint16Array(buffer, 4 * n, n), lo: new Uint16Array(buffer, 6 * n, n) });
