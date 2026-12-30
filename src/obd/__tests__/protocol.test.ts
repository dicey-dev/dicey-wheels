import { decodeDtcs, decodeSupportedPidBitmask, ObdProtocol, parseMode09, parseObdHexResponse,
  parseVin, parseVoltage, PID_DEFINITIONS } from '..';

describe('SAE J1979 live data', () => {
  test.each([
    ['010C', '010C\rSEARCHING...\r41 0C 1A F8\r>', 1726],
    ['010D', '410d64', 100],
    ['0105', '41 05 0A', -30],
    ['0106', '410670', -12.5],
    ['0109', '410990', 12.5],
    ['010E', '410E70', -8],
    ['0110', '411003DE', 9.9],
    ['0111', '4111FF', 100],
    ['0114', '4114A080', 0.8],
    ['0124', '412480004000', 1],
    ['0134', '413480007FFF', 1],
    ['0132', '4132FFF0', -4],
    ['013C', '413C1900', 600],
    ['0142', '41423714', 14.1],
    ['0144', '41448000', 1],
    ['015E', '415E0032', 2.5],
    ['0162', '41626E', -15],
    ['01A6', '41A6FFFFFFFF', 429496729.5],
    ['010C', '7E8 04 41 0C 1A F8 00 00 00', 1726],
    ['010C', '18DAF11004410C1AF8', 1726],
    ['010C', '0: 41 0C 1A\r1: F8', 1726],
  ])('parses %s from %s', (pid, response, expected) => {
    expect(parseObdHexResponse(pid, response)?.numericValue).toBeCloseTo(expected);
  });

  test.each(['NO DATA', 'ERROR', '?', 'UNABLE TO CONNECT', 'STOPPED', '410CFF', '410D11',
    '7F0112', '7E8 06 41 0C 1A F8', '014\n0:410C1AF8\n2:1234'])('ignores invalid or incomplete data %s', response => {
    expect(parseObdHexResponse('010C', response)).toBeNull();
  });

  test('unknown PIDs retain all payload bytes across multi-frame messages', () => {
    expect(parseObdHexResponse('0199', '00C\r0: 41 99 00 01 02 03\r1: 04 05 06 07 08 09\r>'))
      .toMatchObject({ value: '00010203040506070809', rawHex: '00010203040506070809', numericValue: null });
    expect(parseObdHexResponse('0199', '7E8 10 0C 41 99 00 01 02 03\n7E8 21 04 05 06 07 08 09 AA')?.rawHex)
      .toBe('00010203040506070809');
  });

  test('definitions decode their specified byte counts', () => {
    expect(PID_DEFINITIONS.length).toBeGreaterThanOrEqual(60);
    for (const def of PID_DEFINITIONS) {
      const reading = parseObdHexResponse(def.pid, '41' + def.pid.slice(2) + '00'.repeat(def.bytes));
      expect(reading).toBeTruthy();
      expect(reading?.numericValue).not.toBeNaN();
    }
  });

  test('discovers all six bitmask pages, unions ECUs and omits continuation markers', async () => {
    expect(decodeSupportedPidBitmask(0, [0x80, 0x18, 0, 1])).toEqual(['0101', '010C', '010D', '0120']);
    const sendCommand = jest.fn(async (pid: string) =>
      '41' + pid.slice(2) + '80000001' + (pid === '0100' ? '\r410000180000' : ''));
    expect(await new ObdProtocol({ sendCommand }).discoverSupportedPids())
      .toEqual(['0101', '010C', '010D', '0121', '0141', '0161', '0181', '01A1']);
    expect(sendCommand.mock.calls.map(([cmd]) => cmd)).toEqual(['0100', '0120', '0140', '0160', '0180', '01A0']);
  });

  test('stops when the continuation bit is clear', async () => {
    const sendCommand = jest.fn(async () => '410080000000');
    expect(await new ObdProtocol({ sendCommand }).discoverSupportedPids()).toEqual(['0101']);
    expect(sendCommand).toHaveBeenCalledTimes(1);
  });
});

describe('diagnostics', () => {
  test('decodes CAN counted responses with all code families', () => {
    const dtcs = decodeDtcs('00A\r0: 43 04 03 01 52 34\r1: 81 23 C1 00');
    expect(dtcs.map(d => d.code)).toEqual(['P0301', 'C1234', 'B0123', 'U0100']);
    expect(dtcs.map(d => d.system)).toEqual(['powertrain', 'chassis', 'body', 'network']);
    expect(dtcs[0].description).toMatch(/misfire/i);
  });
  test('handles legacy uncounted codes, repeated ECU replies, pending codes and zero padding', () => {
    expect(decodeDtcs('43 01 71 00 00 00 00\r43 01 71 00 00 00 00')).toHaveLength(1);
    expect(decodeDtcs('47 02 01 33 04 20 00 00', 'pending').map(d => [d.code, d.status]))
      .toEqual([['P0133', 'pending'], ['P0420', 'pending']]);
    expect(decodeDtcs('43 00')).toEqual([]);
    expect(decodeDtcs('NO DATA')).toEqual([]);
  });
  test('Mode 04 requires a positive ECU response', async () => {
    const protocol = new ObdProtocol({ sendCommand: async () => '7F 04 22' });
    expect(await protocol.clearDtcs()).toBe(false);
  });
  test('readDtcs rejects adapter and negative ECU responses instead of reporting zero codes', async () => {
    const unable = new ObdProtocol({ sendCommand: async () => 'UNABLE TO CONNECT' });
    await expect(unable.readDtcs()).rejects.toThrow(/communication error/i);

    const neg = new ObdProtocol({ sendCommand: async () => '7F 03 11' });
    await expect(neg.readDtcs()).rejects.toThrow(/rejected DTC request/i);

    const noData = new ObdProtocol({ sendCommand: async () => 'NO DATA' });
    expect(await noData.readDtcs()).toEqual([]);

    // Valid DTC bytes containing "7F03" inside a positive Mode 03 payload (P017F + P0301) must not throw
    const validWith7F = new ObdProtocol({
      sendCommand: async cmd => (cmd === '03' ? '43 02 01 7F 03 01' : 'NO DATA'),
    });
    expect((await validWith7F.readDtcs()).map(d => d.code)).toEqual(['P017F', 'P0301']);
  });
});

describe('adapter and vehicle identification', () => {
  test('parses ATRV independently of echo, whitespace, and case', () => {
    expect(parseVoltage('ATRV\r14.1V\r>')).toBe(14.1);
    expect(parseVoltage('12.85 v')).toBe(12.85);
    expect(parseVoltage('OBD-II v2.1')).toBeNull();
  });
  test('parses numbered and raw ISO-TP VIN responses', () => {
    const vin = '000DEM00000000001';
    expect(parseVin('014\n0:490201303030\n1:44454D30303030\n2:30303030303031')).toBe(vin);
    expect(parseVin('7E8 10 14 49 02 01 30 30 30\r7E8 21 44 45 4D 30 30 30 30\r7E8 22 30 30 30 30 30 30 31')).toBe(vin);
    expect(parseVin('490201303030')).toBeNull();
  });
  test('removes per-record counters and null padding from ASCII fields', () => {
    expect(parseMode09('0904', '49 04 01 41 42 43 44\r49 04 02 45 46 00 00')).toBe('ABCDEF');
    expect(parseMode09('090A', '490A014543550000')).toBe('ECU');
  });
});
