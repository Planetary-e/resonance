import { env } from '@huggingface/transformers';
import { EmbeddingEngine } from '../../core/src/embedding';
import { hashEmbedding, getSharedProjectionMatrix } from '../../core/src/lsh';

const engine = new EmbeddingEngine();

export async function fingerprint(text: string, type: 'need' | 'offer') {
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.useBrowserCache = false;
  env.localModelPath = '/models/';
  const wasm = env.backends.onnx?.wasm;
  if (!wasm) throw new Error('Local matching is unavailable on this device.');
  wasm.numThreads = 1;
  wasm.wasmPaths = {
    wasm: new URL('/runtime/ort-wasm-simd-threaded.wasm', location.href).href,
    mjs: new URL('/runtime/ort-wasm-simd-threaded.mjs', location.href).href,
  };
  await engine.initialize();
  return hashEmbedding(await engine.embedForMatching(text, type), getSharedProjectionMatrix());
}
