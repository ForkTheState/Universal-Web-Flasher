/**
 * Client-side ESP-IDF binary partition table parser and NVS-preserving flash slicer.
 *
 * Scans merged/factory ESP32 firmware images for the ESP-IDF partition table
 * (magic 0x50AA) and optionally slices out 4 KB-aligned NVS partitions so existing
 * Wi-Fi credentials and device settings are preserved across firmware updates.
 */

const PARTITION_MAGIC = 0x50aa;
const PARTITION_ENTRY_SIZE = 32;
const PARTITION_TABLE_MAX_BYTES = 0x1000;
const FLASH_SECTOR_SIZE = 0x1000;

const CANDIDATE_TABLE_OFFSETS = [
  0x8000,
  0x9000,
  0xa000,
  0xc000,
  0x10000,
];

function isValidPartitionEntry(view, pos) {
  if (pos + PARTITION_ENTRY_SIZE > view.byteLength) {
    return false;
  }
  return view.getUint16(pos, true) === PARTITION_MAGIC;
}

function readPartitionEntry(bytes, view, pos) {
  const type = view.getUint8(pos + 2);
  const subtype = view.getUint8(pos + 3);
  const offset = view.getUint32(pos + 4, true);
  const size = view.getUint32(pos + 8, true);
  const flags = view.getUint32(pos + 28, true);

  let labelEnd = pos + 12;
  const labelMax = pos + 28;
  while (labelEnd < labelMax && bytes[labelEnd] !== 0) {
    labelEnd += 1;
  }
  const label = new TextDecoder().decode(bytes.subarray(pos + 12, labelEnd));

  return { type, subtype, offset, size, label, flags };
}

function tryReadTableAt(bytes, view, tableOffset) {
  if (!isValidPartitionEntry(view, tableOffset)) {
    return null;
  }

  const partitions = [];
  const limit = Math.min(bytes.length - PARTITION_ENTRY_SIZE + 1, tableOffset + PARTITION_TABLE_MAX_BYTES);

  for (let pos = tableOffset; pos < limit; pos += PARTITION_ENTRY_SIZE) {
    if (!isValidPartitionEntry(view, pos)) {
      break;
    }
    partitions.push(readPartitionEntry(bytes, view, pos));
  }

  if (partitions.length === 0) {
    return null;
  }

  // Sanity check: at least one entry should have a non-zero size
  const hasSaneEntry = partitions.some((p) => p.size > 0 && p.offset >= tableOffset);
  if (!hasSaneEntry) {
    return null;
  }

  return { tableOffset, partitions };
}

/**
 * Parse the embedded ESP-IDF binary partition table from a merged/factory image.
 * @param {Uint8Array} bytes
 * @returns {{ tableOffset: number, partitions: Array<object> } | null}
 */
export function parseEspPartitionTable(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 0x8020) {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  for (const offset of CANDIDATE_TABLE_OFFSETS) {
    if (offset + PARTITION_ENTRY_SIZE <= bytes.length) {
      const result = tryReadTableAt(bytes, view, offset);
      if (result) {
        return result;
      }
    }
  }

  const scanLimit = Math.min(bytes.length - PARTITION_ENTRY_SIZE, 0x18000);
  for (let offset = 0x8000; offset <= scanLimit; offset += FLASH_SECTOR_SIZE) {
    if (CANDIDATE_TABLE_OFFSETS.includes(offset)) {
      continue;
    }
    const result = tryReadTableAt(bytes, view, offset);
    if (result) {
      return result;
    }
  }

  return null;
}

function isNvsPartition(part) {
  if (part.type !== 1) {
    return false;
  }
  // subtype 2 = nvs, subtype 4 = nvs_keys
  if (part.subtype === 2 || part.subtype === 4) {
    return true;
  }
  return part.label === "nvs" || part.label === "nvs_keys";
}

function mergeContiguousRanges(ranges) {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const merged = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
      prev.labels = [...new Set([...prev.labels, ...curr.labels])];
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

/**
 * Build esptool-js writeFlash segments, optionally slicing around NVS partitions.
 * @param {Uint8Array} factoryBytes
 * @param {{ baseOffset?: number, preserveNvs?: boolean, eraseAll?: boolean }} options
 */
export function buildFlashSegments(
  factoryBytes,
  { baseOffset = 0, preserveNvs = true, eraseAll = false } = {}
) {
  if (!preserveNvs || eraseAll || baseOffset !== 0) {
    return {
      segments: [{ data: factoryBytes, address: baseOffset }],
      preserved: [],
      partitionTable: baseOffset === 0 ? parseEspPartitionTable(factoryBytes) : null,
    };
  }

  const partitionTable = parseEspPartitionTable(factoryBytes);
  if (!partitionTable) {
    return {
      segments: [{ data: factoryBytes, address: baseOffset }],
      preserved: [],
      partitionTable: null,
    };
  }

  const skipRanges = [];
  for (const part of partitionTable.partitions) {
    if (!isNvsPartition(part)) {
      continue;
    }
    const relStart = part.offset - baseOffset;
    const relEnd = relStart + part.size;
    const aligned =
      part.offset % FLASH_SECTOR_SIZE === 0 && part.size % FLASH_SECTOR_SIZE === 0;
    if (!aligned || relStart < 0 || relEnd <= relStart || relStart >= factoryBytes.length) {
      continue;
    }
    skipRanges.push({
      start: relStart,
      end: Math.min(relEnd, factoryBytes.length),
      labels: [part.label || (part.subtype === 4 ? "nvs_keys" : "nvs")],
    });
  }

  if (skipRanges.length === 0) {
    return {
      segments: [{ data: factoryBytes, address: baseOffset }],
      preserved: [],
      partitionTable,
    };
  }

  const mergedSkips = mergeContiguousRanges(skipRanges);
  const segments = [];
  const preserved = [];
  let cursor = 0;

  for (const skip of mergedSkips) {
    if (skip.start > cursor) {
      segments.push({
        data: factoryBytes.subarray(cursor, skip.start),
        address: baseOffset + cursor,
      });
    }
    preserved.push({
      address: baseOffset + skip.start,
      size: skip.end - skip.start,
      labels: skip.labels,
    });
    cursor = skip.end;
  }

  if (cursor < factoryBytes.length) {
    segments.push({
      data: factoryBytes.subarray(cursor),
      address: baseOffset + cursor,
    });
  }

  return {
    segments,
    preserved,
    partitionTable,
  };
}
