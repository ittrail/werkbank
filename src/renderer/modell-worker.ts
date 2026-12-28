/** Liest ein 3D-Modell neben dem Fenster her. Ein Worker je Datei: Schließt die Ansicht, endet er mit ihr. */
import { ModelError, readModel } from '../shared/modell';

const post = postMessage as (m: unknown, t?: Transferable[]) => void;
onmessage = async (e: MessageEvent<{ bytes: ArrayBuffer; name: string }>) => {
  try {
    const m = await readModel(new Uint8Array(e.data.bytes), e.data.name);
    post({ model: m }, [m.positions.buffer, ...(m.colors ? [m.colors.buffer] : [])]);
  } catch (x) { post({ error: x instanceof ModelError ? x.kind : 'broken' }); }
};
