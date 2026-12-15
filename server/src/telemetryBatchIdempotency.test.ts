import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FIRESTORE_BATCH_MAX_OPS,
  chunkWriteOperations,
  deduplicateBatchByEventId,
  deriveMedicionDocId,
} from './telemetryService.js';

test('deriveMedicionDocId is deterministic for identical client_event_id', () => {
  const idA = deriveMedicionDocId('550e8400-e29b-41d4-a716-446655440000');
  const idB = deriveMedicionDocId(' 550e8400-e29b-41d4-a716-446655440000 ');
  const idC = deriveMedicionDocId('550e8400-e29b-41d4-a716-446655440001');

  assert.equal(idA, idB);
  assert.notEqual(idA, idC);
  assert.match(idA, /^evt_[a-f0-9]{32}$/);
});

test('deduplicateBatchByEventId detects repeated client_event_id within same batch', () => {
  const items = [
    { id_sensor: 'SEN-101', valor: 4.5, client_event_id: 'evt-1' },
    { id_sensor: 'SEN-101', valor: 4.5, client_event_id: 'evt-1' },
    { id_sensor: 'SEN-102', valor: 900, client_event_id: 'evt-2' },
    { id_sensor: 'SEN-103', valor: 14 },
  ];

  const { uniqueItems, duplicateIndices } = deduplicateBatchByEventId(items);
  assert.equal(uniqueItems.length, 3);
  assert.deepEqual(Array.from(duplicateIndices), [1]);
});

test('chunkWriteOperations splits operations into Firestore-safe chunks <= 500', () => {
  const ops = Array.from({ length: 1205 }, (_, i) => i);
  const chunks = chunkWriteOperations(ops);

  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, FIRESTORE_BATCH_MAX_OPS);
  assert.equal(chunks[1].length, FIRESTORE_BATCH_MAX_OPS);
  assert.equal(chunks[2].length, 205);
});
