import type { SignedRecoverySnapshot } from "@/simulation/dynamics/recovery-snapshot";

function openDatabase(name: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("snapshots");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function recoveryStorage() {
  return experimentalStorage<SignedRecoverySnapshot>("pitwall-recovery-experiment");
}

export async function experimentalStorage<T>(name: string) {
  const database = await openDatabase(name);
  database.onversionchange = () => database.close();
  const proposed = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  const key = await new Promise<CryptoKey>((resolve, reject) => {
    const transaction = database.transaction("snapshots", "readwrite");
    const store = transaction.objectStore("snapshots");
    const request = store.get("checkpoint-key");
    let key: CryptoKey;
    request.onsuccess = () => {
      key = request.result ?? proposed;
      if (!request.result) store.put(key, "checkpoint-key");
    };
    transaction.oncomplete = () => resolve(key);
    transaction.onabort = () => reject(transaction.error);
  });
  return {
    key,
    read(slot: string) {
      return new Promise<T | undefined>((resolve, reject) => {
        const request = database.transaction("snapshots").objectStore("snapshots").get("save-" + slot);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    },
    write(slot: string, value: T) {
      return new Promise<void>((resolve, reject) => {
        const transaction = database.transaction("snapshots", "readwrite");
        transaction.objectStore("snapshots").put(value, "save-" + slot);
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
      });
    },
  };
}
