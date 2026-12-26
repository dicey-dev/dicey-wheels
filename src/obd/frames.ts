export function hex(byte: number): string {
  return byte.toString(16).toUpperCase().padStart(2, '0');
}

export function toHex(bytes: number[]): string {
  return bytes.map(hex).join('');
}

/**
 * Extract positive replies, keeping ECUs separate. ELM's numbered lines are
 * already ISO-TP payloads. With headers enabled, strip the CAN ID and PCI
 * ourselves and only accept complete, correctly sequenced messages.
 */
export function payloads(request: string, raw: string): number[][] {
  const command = request.toUpperCase().replace(/\s/g, '');
  const prefix = hex(parseInt(command.slice(0, 2), 16) + 0x40) + command.slice(2);
  const messages: string[] = [];
  const frames = new Map<string, { data: string; length: number; next: number }>();
  let numbered = '';
  let nextLine = 0;
  let length = 0;
  function finish() {
    if (numbered && (!length || numbered.length >= length)) {
      messages.push(length ? numbered.slice(0, length) : numbered);
    }
    numbered = '';
    length = 0;
  }

  for (const line of raw.toUpperCase().replace(/SEARCHING\s*\.*|BUS INIT[^\r\n]*?\.\.\./g, '')
    .replace(/([0-9A-F]):/g, '\n$1:').split(/[\r\n>]+/)) {
    let data = line.replace(/\s/g, '');
    if (!data || data === command) continue;
    if (/^[\dA-F]:[\dA-F]+$/.test(data)) {
      const index = parseInt(data[0], 16);
      if (index === 0 && numbered) finish();
      if (index === 0 || (numbered && index === nextLine)) {
        numbered += data.slice(2);
        nextLine = (index + 1) % 16;
      } else numbered = '';
      continue;
    }
    finish();
    if (!/^[\dA-F]+$/.test(data)) continue;
    if (data.length === 3) {
      length = parseInt(data, 16) * 2;
      continue;
    }
    const id = data.match(/^(?:7E[89A-F]|18DAF1[\dA-F]{2})/)?.[0] ?? '';
    data = data.slice(id.length);
    if (id && data.length % 2) data = data.slice(1); // optional DLC
    if (data.length % 2) continue;
    if (data.startsWith(prefix)) messages.push(data);
    else if (data[0] === '0') {
      const end = 2 + parseInt(data[1], 16) * 2;
      if (data.length >= end) messages.push(data.slice(2, end));
    } else if (data[0] === '1') {
      frames.set(id, { data: data.slice(4), length: parseInt(data.slice(1, 4), 16) * 2, next: 1 });
    } else if (data[0] === '2') {
      const frame = frames.get(id);
      if (!frame || frame.next !== parseInt(data[1], 16)) {
        frames.delete(id);
        continue;
      }
      frame.data += data.slice(2);
      frame.next = (frame.next + 1) % 16;
      if (frame.data.length >= frame.length) {
        messages.push(frame.data.slice(0, frame.length));
        frames.delete(id);
      }
    }
  }
  finish();
  return messages.filter(m => m.startsWith(prefix) && m.length % 2 === 0)
    .map(m => m.slice(prefix.length).match(/../g)?.map(b => parseInt(b, 16)) ?? []);
}
