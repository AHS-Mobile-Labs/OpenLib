/**
 * Decodes raw Firestore REST JSON Value objects (_raw_typed/*.raw.json)
 * into native JavaScript values without silently discarding types.
 */

function decodeFirestoreValue(val, stats = null) {
  if (val === null || val === undefined) return null;
  if (typeof val !== "object") return val;

  if ("nullValue" in val) {
    if (stats) stats.nulls += 1;
    return null;
  }
  if ("booleanValue" in val) {
    if (stats) stats.booleans += 1;
    return Boolean(val.booleanValue);
  }
  if ("integerValue" in val) {
    if (stats) stats.integers += 1;
    const raw = String(val.integerValue);
    const num = Number(raw);
    if (!Number.isSafeInteger(num)) {
      throw new Error(`Integer precision loss for value: ${raw}`);
    }
    return num;
  }
  if ("doubleValue" in val) {
    if (stats) stats.doubles += 1;
    const num = Number(val.doubleValue);
    if (!Number.isFinite(num)) {
      throw new Error(`Non-finite doubleValue: ${val.doubleValue}`);
    }
    return num;
  }
  if ("timestampValue" in val) {
    if (stats) stats.nativeTimestamps += 1;
    const iso = new Date(val.timestampValue).toISOString();
    return iso;
  }
  if ("stringValue" in val) {
    if (stats) stats.strings += 1;
    return String(val.stringValue);
  }
  if ("bytesValue" in val) {
    if (stats) stats.bytes += 1;
    return { __firestoreType: "bytes", base64: val.bytesValue };
  }
  if ("referenceValue" in val) {
    if (stats) stats.references += 1;
    return { __firestoreType: "reference", path: val.referenceValue };
  }
  if ("geoPointValue" in val) {
    if (stats) stats.geopoints += 1;
    return {
      __firestoreType: "geopoint",
      latitude: Number(val.geoPointValue.latitude),
      longitude: Number(val.geoPointValue.longitude)
    };
  }
  if ("arrayValue" in val) {
    if (stats) stats.arrays += 1;
    const items = val.arrayValue?.values || [];
    return items.map((item) => decodeFirestoreValue(item, stats));
  }
  if ("mapValue" in val) {
    if (stats) stats.maps += 1;
    const out = {};
    const fields = val.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v, stats);
    }
    return out;
  }

  throw new Error(`Unsupported Firestore value wrapper: ${JSON.stringify(Object.keys(val))}`);
}

function decodeRawDocument(rawDoc, stats = null) {
  const docPath = String(rawDoc.name || "").replace(
    /^projects\/[^/]+\/databases\/[^/]+\/documents\//,
    ""
  );
  const id = docPath.split("/").pop();
  const data = {};
  for (const [k, v] of Object.entries(rawDoc.fields || {})) {
    data[k] = decodeFirestoreValue(v, stats);
  }
  return {
    id,
    path: docPath,
    createTime: rawDoc.createTime || null,
    updateTime: rawDoc.updateTime || null,
    data
  };
}

function parseIsoTimestamp(value, fallback = null) {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value === "number" && Number.isFinite(value)) {
    // Support seconds vs ms epochs safely
    const ms = value < 1e12 ? value * 1000 : value;
    return new Date(ms).toISOString();
  }
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid timestamp value: ${value}`);
  }
  return parsed.toISOString();
}

module.exports = {
  decodeFirestoreValue,
  decodeRawDocument,
  parseIsoTimestamp
};
