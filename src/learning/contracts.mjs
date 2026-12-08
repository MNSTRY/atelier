import fs from 'node:fs';
import { createHash } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { canonicalize } from '../attestation/jcs.mjs';

export const LEARNING_MAX_BYTES = 256 * 1024;
export const LEARNING_MAX_EVENTS = 10000;
export const LEARNING_MAX_JOURNAL_BYTES = 32 * 1024 * 1024;
// Minimum ordinary-write headroom; the store also reserves a complete event
// and one event slot for every active binding after each prospective write.
export const LEARNING_WITHDRAWAL_RESERVE_BYTES = 1024 * 1024;
export const LEARNING_WITHDRAWAL_RESERVE_EVENTS = 128;
export const learningSchema = JSON.parse(fs.readFileSync(new URL('../../contracts/atelier-learning.v1.schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv); ajv.addSchema(learningSchema);
const validators = new Map();
const operations = new Set(['capture', 'propose', 'decide', 'activate', 'withdraw']);

// Canonical JSON, not a signature or evidence of the identity of the caller.
export function learningDigest(value) {
  return `sha256:${createHash('sha256').update(canonicalize(value)).digest('hex')}`;
}

// Exact UTF-8 byte length of a JSON-escaped string (matching RFC 8785 / JSON.stringify)
// computed incrementally without allocating a large serialized buffer.
export function encodedJsonStringBytes(str, maxAllowed = Infinity) {
  let total = 2; // opening and closing quotes
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code === 0x22 || code === 0x5c || code === 0x08 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d) {
      total += 2;
    } else if (code < 0x20) {
      total += 6; // \u00XX
    } else if (code < 0x80) {
      total += 1;
    } else if (code < 0x800) {
      total += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        total += 4;
        i += 1;
      } else {
        total += 6; // lone surrogate escaped as \uXXXX
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      total += 6; // lone low surrogate escaped as \uXXXX
    } else {
      total += 3;
    }
    if (total > maxAllowed) return total;
  }
  return total;
}

export function boundedLearningValue(value) {
  const visited = new Set();
  let approxBytes = 0;
  const charge = (n) => {
    approxBytes += n;
    if (approxBytes > LEARNING_MAX_BYTES) throw new Error('learning value exceeds byte ceiling');
  };
  function walk(item, depth) {
    if (depth > 24) throw new Error('learning value exceeds depth ceiling');
    if (item === null) { charge(4); return; }
    if (typeof item === 'boolean') { charge(item ? 4 : 5); return; }
    if (typeof item === 'string') {
      if (item.includes('\u0000') || item.length > LEARNING_MAX_BYTES) throw new Error('invalid learning text');
      charge(encodedJsonStringBytes(item, LEARNING_MAX_BYTES - approxBytes + 1));
      return;
    }
    if (typeof item === 'number' && Number.isFinite(item)) {
      charge(String(item).length);
      return;
    }
    if (typeof item !== 'object' || visited.has(item)) throw new Error('learning value must be JSON');
    if (!Array.isArray(item) && ![null, Object.prototype].includes(Object.getPrototypeOf(item))) throw new Error('learning value must be plain JSON');
    visited.add(item);
    const keys = Reflect.ownKeys(item);
    if (keys.length > 1024) throw new Error('learning value exceeds member ceiling');
    const isArr = Array.isArray(item);
    if (isArr && Object.keys(item).length !== item.length) throw new Error('learning array must be dense');
    charge(2);
    let fieldCount = 0;
    for (const key of keys) {
      if (typeof key !== 'string') throw new Error('learning value must be plain JSON');
      if (isArr && key === 'length') continue;
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw new Error('learning value must be plain JSON');
      if (fieldCount > 0) charge(1);
      if (!isArr) charge(encodedJsonStringBytes(key, LEARNING_MAX_BYTES - approxBytes + 1) + 1);
      fieldCount += 1;
      walk(descriptor.value, depth + 1);
    }
    visited.delete(item);
  }
  walk(value, 0);
  if (Buffer.byteLength(canonicalize(value)) > LEARNING_MAX_BYTES) throw new Error('learning value exceeds byte ceiling');
  return structuredClone(value);
}

export function validateLearningValue(definition, value) {
  try { boundedLearningValue(value); } catch (error) { return [error.message]; }
  if (!Object.hasOwn(learningSchema.$defs, definition)) return ['unknown learning definition'];
  if (!validators.has(definition)) validators.set(definition, ajv.getSchema(`${learningSchema.$id}#/$defs/${definition}`));
  const validate = validators.get(definition);
  return validate(value) ? [] : ['learning document does not match the contract'];
}

export function validateLearningInput(operation, input) {
  return operations.has(operation) ? validateLearningValue(`${operation}Input`, input) : ['unknown learning operation'];
}
