// Worker istemcisi. Worker açılamazsa işlemleri ana iş parçacığında çalıştırır.
let worker = null;
let failed = false;
let seq = 0;
const pending = new Map();

function getWorker() {
  if (worker || failed) return worker;
  try {
    worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data.result);
    };
    worker.onerror = () => {
      failed = true;
      worker = null;
      for (const [, p] of pending) p.retry();
      pending.clear();
    };
  } catch {
    failed = true;
  }
  return worker;
}

async function local(op, args) {
  const { OPS } = await import('./worker.js');
  await new Promise((r) => setTimeout(r, 30)); // arayüz "işleniyor" durumunu çizebilsin
  return OPS[op](args);
}

export function run(op, args) {
  const w = getWorker();
  if (!w) return local(op, args);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, retry: () => local(op, args).then(resolve, reject) });
    w.postMessage({ id, op, args });
  });
}
