// Small, uncompressed ZIP for the fixed, public text resources bundled with the portal.
export function integrationArchive(files: Record<string, unknown>) {
  const text = new TextEncoder();
  const local: number[] = [],
    index: number[] = [];
  const word = (n: number) => [n & 255, (n >>> 8) & 255];
  const long = (n: number) => [...word(n), ...word(n >>> 16)];
  const entries = Object.entries(files);
  for (const [path, value] of entries) {
    const name = text.encode(path),
      bytes = text.encode(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
    let crc = -1;
    for (const b of bytes) {
      crc ^= b;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const header = [
      ...word(20),
      ...word(0x800),
      ...word(0),
      ...word(0),
      ...word(33),
      ...long(~crc),
      ...long(bytes.length),
      ...long(bytes.length),
      ...word(name.length),
      0,
      0,
    ];
    index.push(
      ...long(0x02014b50),
      ...word(20),
      ...header,
      ...long(0),
      ...long(0),
      ...word(0),
      ...long(local.length),
      ...name,
    );
    local.push(...long(0x04034b50), ...header, ...name);
    for (const byte of bytes) local.push(byte);
  }
  const end = [
    ...long(0x06054b50),
    ...long(0),
    ...word(entries.length),
    ...word(entries.length),
    ...long(index.length),
    ...long(local.length),
    0,
    0,
  ];
  return new Blob([new Uint8Array(local), new Uint8Array(index), new Uint8Array(end)], {
    type: 'application/zip',
  });
}
