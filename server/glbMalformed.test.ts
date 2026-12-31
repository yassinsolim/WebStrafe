import { describe, expect, it } from 'vitest';
import { stripMaterialsFromGlb } from './glb';

const JSON_CHUNK_TYPE = 0x4e4f534a;
const BIN_CHUNK_TYPE = 0x004e4942;

/** a valid JSON chunk followed by a BIN chunk that claims `binLength` bytes but holds 4 */
function glbWithBinLength(binLength: number): Uint8Array {
  const json = new TextEncoder().encode('{"asset":{"version":"2.0"}} ');
  const out = new Uint8Array(12 + 8 + json.byteLength + 8 + 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.byteLength, true);
  view.setUint32(12, json.byteLength, true);
  view.setUint32(16, JSON_CHUNK_TYPE, true);
  out.set(json, 20);
  view.setUint32(20 + json.byteLength, binLength, true);
  view.setUint32(24 + json.byteLength, BIN_CHUNK_TYPE, true);
  return out;
}

describe('stripMaterialsFromGlb with a damaged file', () => {
  it('reads the same file when the chunk length is right', () => {
    expect(() => stripMaterialsFromGlb(glbWithBinLength(4))).not.toThrow();
  });

  it('rejects a chunk cut off by the end of the file', () => {
    expect(() => stripMaterialsFromGlb(glbWithBinLength(400))).toThrow(/past the end/);
  });

  it('rejects a chunk length above 2^31 instead of looping forever', () => {
    // 0xfffffff8 read as a signed int is -8, exactly one chunk header back
    expect(() => stripMaterialsFromGlb(glbWithBinLength(0xfffffff8))).toThrow(/past the end/);
  });
});
