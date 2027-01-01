import { meshChunk, type MeshJob } from './sdf';

self.onmessage = (e: MessageEvent<MeshJob>) => {
  const o = meshChunk(e.data);
  (self as unknown as Worker).postMessage(o, [o.pos.buffer, o.nor.buffer, o.col.buffer, o.mat.buffer, o.mat2.buffer, o.gi.buffer, o.idx.buffer] as Transferable[]);
};
