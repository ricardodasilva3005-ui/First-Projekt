/** Files in and out. Inside the app via the Android shell, in a browser via a download. */
interface Native {
  begin(name: string, mime: string): void;
  append(base64: string): void;
  finish(share: boolean): void;
}
declare global {
  interface Window {
    TeiloNative?: Native;
    teiloOpen?: (url: string, name: string) => void;
    teiloBack?: () => boolean;
    teiloSaved?: (ok: boolean) => void;
  }
}

export const canShare = () => !!window.TeiloNative;

/** Resolves to false if the user backed out of the save dialog. */
export async function deliver(file: { name: string; mime: string; data: Uint8Array }, share: boolean): Promise<boolean> {
  const n = window.TeiloNative;
  if (!n) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([file.data as BlobPart], { type: file.mime }));
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return true;
  }
  n.begin(file.name, file.mime);
  const step = 768 * 1024; // divisible by 3, so the chunks join without padding
  for (let i = 0; i < file.data.length; i += step) {
    n.append(await base64(file.data.subarray(i, i + step)));
  }
  return new Promise((done) => { window.teiloSaved = done; n.finish(share); });
}

function base64(b: Uint8Array): Promise<string> {
  return new Promise((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok((r.result as string).slice((r.result as string).indexOf(',') + 1));
    r.onerror = () => bad(new Error('Die Datei konnte nicht gespeichert werden.'));
    r.readAsDataURL(new Blob([b as BlobPart]));
  });
}
