import type { DtcCode, EcuInfo, PidReading } from '@/types';
import { decodeDtcs } from './dtcCatalog';
import { payloads } from './frames';
import { decodeSupportedPidBitmask, mode01, parseObdHexResponse } from './pidRegistry';

export interface ObdTransport {
  sendCommand(command: string, timeoutMs: number): Promise<string>;
  disconnect(): Promise<void>;
}

export function parseVoltage(response: string): number | null {
  const match = response.match(/\b(\d+(?:\.\d+)?)\s*V\b/i);
  return match ? Number(match[1]) : null;
}

export function parseMode09(pid: string, raw: string): string | null {
  const chunks = payloads(pid, raw);
  const chars = chunks.flatMap(chunk => chunk[0] < 32 ? chunk.slice(1) : chunk);
  const value = chars.filter(b => b >= 32 && b <= 126).map(b => String.fromCharCode(b)).join('').trim();
  return value || null;
}

export function parseVin(raw: string): string | null {
  const vin = parseMode09('0902', raw);
  return vin?.match(/[A-HJ-NPR-Z0-9]{17}/i)?.[0] ?? null;
}

function adapterText(raw: string, echo: string): string | null {
  const text = raw.replace(/>/g, '').trim().replace(new RegExp('^' + echo + '\\s*', 'i'), '').trim();
  return !text || /^(?:\?|NO DATA|ERROR|UNABLE TO CONNECT|STOPPED)/i.test(text) ? null : text;
}

export class ObdProtocol {
  constructor(private readonly transport: Pick<ObdTransport, 'sendCommand'>) {}

  sendCommand(command: string, timeoutMs = 1800): Promise<string> {
    return this.transport.sendCommand(command.trim().toUpperCase(), timeoutMs);
  }

  async initialize(): Promise<EcuInfo> {
    const adapterVersion = adapterText(await this.sendCommand('ATZ', 4000), 'ATZ');
    for (const cmd of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', 'ATST32', 'ATSP0']) {
      const reply = await this.sendCommand(cmd);
      // Some adapters lack adaptive timing and formatting options.
      if (cmd === 'ATSP0' && !/OK/i.test(reply)) throw new Error('OBD adapter protocol selection failed');
    }
    const supportedPids = await this.discoverSupportedPids();
    if (!supportedPids.length) throw new Error('No ECU response. Check the ignition and OBD adapter.');
    const protocol = adapterText(await this.sendCommand('ATDP'), 'ATDP');
    const batteryVoltage = await this.readVoltage();
    const vin = parseVin(await this.sendCommand('0902', 3000));
    const calibrationId = parseMode09('0904', await this.sendCommand('0904', 3000));
    const ecuName = parseMode09('090A', await this.sendCommand('090A', 3000));
    const monitor = supportedPids.includes('0101') ? await this.readPid('0101') : null;
    const status = parseInt(monitor?.rawHex.slice(0, 2) ?? '00', 16);
    return { adapterVersion, protocol, batteryVoltage, supportedPids, vin, calibrationId, ecuName,
      milOn: !!(status & 128), dtcCount: status & 127 };
  }

  async discoverSupportedPids(): Promise<string[]> {
    const pids = new Set<string>();
    for (let base = 0; base <= 0xa0; base += 32) {
      const cmd = mode01(base);
      const replies = payloads(cmd, await this.sendCommand(cmd, base === 0 ? 12000 : 3000));
      let more = false;
      for (const bytes of replies) {
        if (bytes.length < 4) continue;
        for (const pid of decodeSupportedPidBitmask(base, bytes)) {
          if (pid === mode01(base + 32)) more = true;
          else pids.add(pid);
        }
      }
      if (!more) break;
    }
    return [...pids].sort();
  }

  async readPid(pid: string): Promise<PidReading | null> {
    return parseObdHexResponse(pid, await this.sendCommand(pid));
  }

  async readVoltage(): Promise<number | null> {
    return parseVoltage(await this.sendCommand('ATRV'));
  }

  async readDtcs(): Promise<DtcCode[]> {
    const rawStored = await this.sendCommand('03', 4000);
    assertValidDtcResponse('03', rawStored);
    const rawPending = await this.sendCommand('07', 4000);
    assertValidDtcResponse('07', rawPending);
    const stored = decodeDtcs(rawStored, 'stored');
    const pending = decodeDtcs(rawPending, 'pending');
    return [...stored, ...pending];
  }

  async clearDtcs(): Promise<boolean> {
    return payloads('04', await this.sendCommand('04', 5000)).length > 0;
  }
}

const ADAPTER_ERROR_RE =
  /\b(UNABLE TO CONNECT|BUS INIT(?:\.\.\.)?\s*ERROR|CAN ERROR|FB ERROR|DATA ERROR|BUFFER FULL|STOPPED|BUS BUSY|ACT ALERT|LV RESET|ERROR)\b|^\s*\?\s*$/;

function assertValidDtcResponse(mode: '03' | '07', raw: string): void {
  const cleaned = raw.toUpperCase().replace(/>/g, '').trim();
  if (!cleaned) {
    throw new Error(`No response from ECU reading DTCs (Mode ${mode})`);
  }
  if (ADAPTER_ERROR_RE.test(cleaned)) {
    throw new Error(`Adapter/ECU communication error (Mode ${mode}): ${cleaned}`);
  }
  for (const rawLine of cleaned.split(/[\r\n]+/)) {
    let line = rawLine.replace(/\s+/g, '');
    if (!line) continue;
    // Strip optional CAN response ID (11-bit 7E8-7EF or 29-bit 18DAF1xx) and single-frame PCI byte
    const idMatch = line.match(/^(?:7E[89A-F]|18DAF1[\dA-F]{2})/);
    if (idMatch) {
      line = line.slice(idMatch[0].length);
      if (line.length % 2 === 1) line = line.slice(1);
    }
    if (/^0[3-7]7F/.test(line)) line = line.slice(2);
    if (line.startsWith(`7F${mode}`)) {
      throw new Error(`ECU rejected DTC request (Mode ${mode}): ${cleaned}`);
    }
  }
}
