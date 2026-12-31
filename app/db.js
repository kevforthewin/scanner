// Gespeicherte Scans (IndexedDB, nur auf diesem Gerät).
// scans: {id, name, updated, thumb, pageIds} – klein, für die Liste. pages: Fotos und fertige Seiten.

/** Öffnet die Datenbank je Zugriff neu: iOS kappt offene Verbindungen, wenn die App im Hintergrund war. */
async function transact(mode, work) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('scanner', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('scans', { keyPath: 'id' });
      req.result.createObjectStore('pages', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(['scans', 'pages'], mode);
      const read = work(tx.objectStore('scans'), tx.objectStore('pages'));
      tx.oncomplete = () => resolve(read?.map((r) => r.result));
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** Alle Scans, neueste zuerst. */
export async function listScans() {
  const [scans] = await transact('readonly', (scans) => [scans.getAll()]);
  return scans.sort((a, b) => b.updated - a.updated);
}

export function loadPages(scan) {
  return transact('readonly', (_, pages) => scan.pageIds.map((id) => pages.get(id)));
}

/** Schreibt den Scan samt geänderter Seiten und entfernt gelöschte – ganz oder gar nicht. */
export async function saveScan(scan, { put = [], remove = [] } = {}) {
  await transact('readwrite', (scans, pages) => {
    scans.put(scan);
    put.forEach((page) => pages.put(page));
    remove.forEach((id) => pages.delete(id));
  });
}

export async function deleteScan(scan) {
  await transact('readwrite', (scans, pages) => {
    scans.delete(scan.id);
    scan.pageIds.forEach((id) => pages.delete(id));
  });
}
