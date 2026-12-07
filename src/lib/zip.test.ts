import { describe, expect, it } from 'vitest';
import { crc32, zip } from './zip';

describe('zip', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it('writes stored entries with a central directory', async () => {
    const blob = zip([
      { name: 'a.txt', data: 'hello' },
      { name: '场景/b.bin', data: new Uint8Array([1, 2, 3]) },
    ]);
    const b = new Uint8Array(await blob.arrayBuffer());
    const v = new DataView(b.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    // first entry: name then data, stored
    expect(new TextDecoder().decode(b.subarray(30, 35))).toBe('a.txt');
    expect(new TextDecoder().decode(b.subarray(35, 40))).toBe('hello');
    expect(v.getUint32(14, true)).toBe(crc32(new TextEncoder().encode('hello')));
    // end of central directory: 2 entries, offset points at the first central header
    const end = b.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);
    const cd = v.getUint32(end + 16, true);
    expect(v.getUint32(cd, true)).toBe(0x02014b50);
    expect(v.getUint32(end + 12, true)).toBe(end - cd);
    // UTF-8 flag on the second name
    const second = 40;
    expect(v.getUint16(second + 6, true) & 0x0800).toBe(0x0800);
  });
});
