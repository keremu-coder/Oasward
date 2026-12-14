import assert from 'node:assert/strict';
import { test } from 'node:test';
import { useCorePool } from './core.server';
import { uploadDocument } from './evidence.server';
import { useStore, FileStore } from './store';

test('evidence persistence holds the record lease but scanning releases it for another company', async () => {
  let held = false;
  let writes = 0;
  let scanned = false;
  const store = {
    get: async () => null,
    put: async () => {},
    async critical<T>(job: () => Promise<T>): Promise<T> {
      assert.equal(held, false);
      held = true;
      try { return await job(); } finally { held = false; }
    },
  };
  useStore(store);
  const db = {
    async query(sql: string) {
      if (sql.includes('submit_evidence')) return { rows: [{ id: '33333333-3333-4333-8333-333333333333' }] };
      if (sql.includes('record_scan')) return { rows: [{ state: 'clean' }] };
      return { rows: [{ demo: false }] };
    },
    release() {},
  };
  useCorePool({ query: db.query, connect: async () => db });
  try {
    const result = await uploadDocument(
      { tenant: '11111111-1111-4111-8111-111111111111', owner: '22222222-2222-4222-8222-222222222222' },
      'co-12345678', '22222222-2222-4222-8222-222222222222',
      { type: 'external_document', subjectType: 'invoice', subjectRef: 'invoice-1', name: 'invoice.pdf', mime: 'application/pdf', bytes: Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n') },
      { write: async () => { assert.equal(held, true); writes++; }, read: async () => null },
      async () => {
        assert.equal(held, false, 'external scanner cannot retain the shared record lease');
        await store.critical(async () => { assert.equal(held, true); });
        scanned = true;
        return { verdict: 'clean', engine: 'test', detail: 'test response' };
      },
    );
    assert.equal(writes, 1);
    assert.equal(scanned, true);
    assert.deepEqual(result, { ok: true, id: '33333333-3333-4333-8333-333333333333', scan: 'clean' });
  } finally { useStore(new FileStore()); useCorePool(null); }
});
